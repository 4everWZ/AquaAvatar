extends SceneTree
var trace: Dictionary
var mats: PackedFloat32Array
var morph: PackedFloat32Array
var skel: Skeleton3D
var bone_src: Array[int]=[]
var bone_local: Array[Transform3D]=[]
var source_nodes: Dictionary={}
var mesh_rows: Array=[]
var non_skin: Array=[]
var all_mats: Dictionary={}
var toon_cache: Dictionary={}
var fallback_tex:ImageTexture
var scene: Node3D
var camera: Camera3D
var spring: SpringBoneSimulator3D
var spring_chain: Array[int]=[]
var spring_tip: int=-1
var spring_delta: Array=[]
var spring_on:=false
var spring_max: float=0.
var pose_error: float=0.
var morph_error: float=0.
var output: String
var sid: String
var mode: String
var form: String
var marker: String
var ready_time: int
var warm_time: float
var frames: Array=[]
var injection_count:int=0
var spring_events:int=0
var cols: int
var node_count: int
var frame_index:int=0
var source_pose: Array[Transform3D]=[]
var start_time:int

func _initialize():
	call_deferred("run")

func src_transform(f:int,i:int)->Transform3D:
	var a=(f*node_count+i)*16
	return Transform3D(Basis(Vector3(mats[a],mats[a+1],mats[a+2]),Vector3(mats[a+4],mats[a+5],mats[a+6]),Vector3(mats[a+8],mats[a+9],mats[a+10])),Vector3(mats[a+12],mats[a+13],mats[a+14]))

func put(name:String,value):
	var f=FileAccess.open(output+"/"+name,FileAccess.WRITE)
	f.store_string(JSON.stringify(value))
	f.close()

func mark(tag:String):
	put(sid+"-phase.json",{"phase":tag,"time":Time.get_ticks_msec()})

func walk(n:Node,names:Dictionary):
	if n is MeshInstance3D:
		var m:=n as MeshInstance3D
		var idx:int=names.get(str(m.name),-1)
		if idx<0:
			push_error("unmapped mesh "+str(m.name));quit(3);return
		var src:Dictionary=trace.nodes[idx]
		var weights:Array[int]=[]
		for k in range(m.get_blend_shape_count()):
			var nm:=str(m.mesh.get_blend_shape_name(k))
			var col=-1
			for i in trace.morphColumns.size():
				if int(trace.morphColumns[i][0])==int(src.mesh) and trace.morphColumns[i][1]==nm:col=i;break
			if col<0:push_error("unmapped morph "+nm);quit(3);return
			weights.append(col)
		mesh_rows.append({"node":m,"src":idx,"mesh":src.mesh,"cols":weights})
		if m.skin==null:non_skin.append({"node":m,"src":idx})
		for k in m.mesh.get_surface_count():
			var material=m.mesh.surface_get_material(k)
			if material is BaseMaterial3D:all_mats[material.get_instance_id()]=material
	for c in n.get_children():walk(c,names)


func make_toon(original:BaseMaterial3D)->ShaderMaterial:
	var key:=original.get_instance_id()
	if toon_cache.has(key):return toon_cache[key]
	var mode_decl:="unshaded,cull_back"
	if original.cull_mode==BaseMaterial3D.CULL_DISABLED:mode_decl="unshaded,cull_disabled"
	elif original.cull_mode==BaseMaterial3D.CULL_FRONT:mode_decl="unshaded,cull_front"
	var mode_alpha:=""
	if original.transparency==BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR:mode_alpha="ALPHA=a; ALPHA_SCISSOR_THRESHOLD=cut;"
	elif original.transparency!=BaseMaterial3D.TRANSPARENCY_DISABLED:
		mode_alpha="ALPHA=a;"
		if original.transparency==BaseMaterial3D.TRANSPARENCY_ALPHA_DEPTH_PRE_PASS:mode_decl+=",depth_prepass_alpha"
	var s:=Shader.new()
	s.code="""shader_type spatial;
render_mode %s;
uniform sampler2D base_tex:source_color,filter_linear_mipmap;
uniform vec4 base_factor:source_color=vec4(1);
uniform bool vertex_col=false;
uniform float cut=0.5;
vec3 to_srgb(vec3 c){return mix(12.92*c,1.055*pow(max(c,vec3(0)),vec3(1./2.4))-.055,step(vec3(.0031308),c));}
vec3 to_linear(vec3 c){return mix(c/12.92,pow(max((c+.055)/1.055,vec3(0)),vec3(2.4)),step(vec3(.04045),c));}
void fragment(){
 vec4 tex=texture(base_tex,UV);vec4 vc=vertex_col?COLOR:vec4(1.0);
 vec3 alb=to_srgb(tex.rgb)*to_srgb(base_factor.rgb)*vc.rgb;
 float a=tex.a*base_factor.a*vc.a;
 vec3 n=normalize(NORMAL),l=normalize((VIEW_MATRIX*vec4(1.8,2.8,2.2,0.0)).xyz);
 float c=smoothstep(.46,.55,dot(n,l)*.5+.5);
 vec3 shade=mix(alb*vec3(.76,.82,.94),alb,c);
 float r=smoothstep(.55,.88,pow(clamp(1.-max(dot(n,VIEW),0.),0.,1.),3.));
 shade+=vec3(.61,.91,.97)*r*.16;
 ALBEDO=to_linear(clamp(shade,vec3(0),vec3(1)));
 %s
}""" % [mode_decl,mode_alpha]
	var m:=ShaderMaterial.new();m.shader=s
	m.set_shader_parameter("base_tex",original.albedo_texture if original.albedo_texture else fallback_tex)
	m.set_shader_parameter("base_factor",original.albedo_color)
	m.set_shader_parameter("vertex_col",original.vertex_color_use_as_albedo)
	m.set_shader_parameter("cut",original.alpha_scissor_threshold)
	toon_cache[key]=m
	return m

func apply_toon():
	var img:=Image.create(1,1,false,Image.FORMAT_RGBA8)
	img.fill(Color.WHITE);fallback_tex=ImageTexture.create_from_image(img)
	for rec in mesh_rows:
		var mesh:MeshInstance3D=rec.node
		for i in mesh.mesh.get_surface_count():
			var base=mesh.mesh.surface_get_material(i)
			if base is BaseMaterial3D:mesh.set_surface_override_material(i,make_toon(base))

func set_pose(i:int):
	frame_index=i
	var world_inv:=skel.global_transform.affine_inverse()
	for b in range(bone_src.size()):source_pose[b]=src_transform(i,bone_src[b])
	# Keep the authentic current pose on every other bone. On the spring study
	# chain alone, replace the prior engine's hair local state with its authored rest.
	for b in range(bone_src.size()):
		var p:=skel.get_bone_parent(b)
		var local:Transform3D=source_pose[p].affine_inverse()*source_pose[b] if p>=0 else world_inv*source_pose[b]
		if spring_on and spring_chain.has(b):local=skel.get_bone_rest(b)
		skel.set_bone_pose(b,local)
	for rec in non_skin:
		rec.node.global_transform=src_transform(i,rec.src)
	for rec in mesh_rows:
		for k in range(rec.cols.size()):
			rec.node.set_blend_shape_value(k,morph[i*cols+rec.cols[k]])
	skel.force_update_all_bone_transforms()
	if i in [0,60,90,130,179]:
		for b in range(bone_src.size()):
			if spring_on and spring_chain.has(b):continue
			var actual:Transform3D=skel.global_transform*skel.get_bone_global_pose(b)
			pose_error=max(pose_error,actual.origin.distance_to(source_pose[b].origin))
		for rec in mesh_rows:
			for j in range(rec.cols.size()):
				morph_error=max(morph_error,abs(rec.node.get_blend_shape_value(j)-morph[i*cols+rec.cols[j]]))

func after_spring():
	spring_events+=1
	if spring_tip<0:return
	var tip=(skel.global_transform*skel.get_bone_global_pose(spring_tip)).origin
	var target=source_pose[spring_tip].origin
	var dist=tip.distance_to(target)
	spring_max=max(spring_max,dist)
	if spring_delta.size()<300:spring_delta.append([frame_index,dist,tip.x,tip.y,tip.z])

func make_spring():
	var names:=["J_Sec_Hair1_18","J_Sec_Hair2_18","J_Sec_Hair3_18","J_Sec_Hair4_18"] if form=="chibi" else ["DS_hair_01_1_01","DS_hair_01_1_02","DS_hair_01_1_03","DS_hair_01_1_04"]
	for name in names:
		var b:=skel.find_bone(name)
		if b<0:push_error("missing chain");quit(3);return
		spring_chain.append(b)
	spring_tip=spring_chain[-1]
	spring=SpringBoneSimulator3D.new()
	spring.name="MatchedHairSpring"
	skel.add_child(spring)
	spring.setting_count=1
	spring.set_root_bone(0,spring_chain[0])
	spring.set_end_bone(0,spring_chain[-1])
	spring.set_stiffness(0,0.8)
	spring.set_drag(0,0.32)
	spring.set_gravity(0,0.0)
	spring.set_radius(0,0.007 if form=="chibi" else 0.009)
	# Authored hair chain only; avoid claiming skin/cloth collisions from a generic capsule.
	# Optional head collider would need source surface fit and independent contact gate.
	spring.modification_processed.connect(after_spring)
	spring_on=true

func run():
	start_time=Time.get_ticks_msec()
	var a:=OS.get_cmdline_user_args()
	form=a[0];mode=a[1];output=a[2];var model_path:=a[3];var data_path:=a[4]; sid=form+"-"+mode;marker=sid+"-phase.json"
	trace=JSON.parse_string(FileAccess.get_file_as_string(data_path+"/"+form+"-meta.json"))
	mats=FileAccess.get_file_as_bytes(data_path+"/"+form+"-mat.f32").to_float32_array()
	morph=FileAccess.get_file_as_bytes(data_path+"/"+form+"-morph.f32").to_float32_array()
	node_count=trace.nodes.size();cols=trace.morphColumns.size()
	Engine.max_fps=30
	root.size=Vector2i(400,400)
	root.transparent_bg=false
	var env:=WorldEnvironment.new()
	env.environment=Environment.new()
	env.environment.background_mode=Environment.BG_COLOR
	env.environment.background_color=Color(0.94,0.95,0.97)
	env.environment.ambient_light_source=Environment.AMBIENT_SOURCE_COLOR
	env.environment.ambient_light_color=Color(0.75,0.82,0.94)
	env.environment.ambient_light_energy=0.7
	env.environment.tonemap_mode=Environment.TONE_MAPPER_LINEAR
	root.add_child(env)
	var light:=DirectionalLight3D.new()
	root.add_child(light)
	light.position=Vector3(1.8,2.8,2.2)
	light.look_at(Vector3.ZERO)
	light.light_energy=0.9
	light.shadow_enabled=false
	var doc:=GLTFDocument.new()
	var st:=GLTFState.new()
	var import_start:=Time.get_ticks_msec()
	var err:=doc.append_from_file(model_path,st)
	if err!=OK:push_error("GLTF "+str(err));quit(2);return
	scene=doc.generate_scene(st) as Node3D
	root.add_child(scene)
	var import_ms:=Time.get_ticks_msec()-import_start
	skel=st.get_skeletons()[0].get_godot_skeleton()
	var name_map:={}
	for i in range(node_count):
		var gn:=st.get_nodes()[i]
		if gn.mesh>=0:name_map[str(gn.resource_name)]=i
		source_nodes[trace.nodes[i].name]=i
	for b in skel.get_bone_count():
		var key:=str(skel.get_bone_name(b))
		if not source_nodes.has(key):push_error("missing source bone "+key);quit(3);return
		bone_src.append(int(source_nodes[key]))
		source_pose.append(Transform3D.IDENTITY)
	walk(scene,name_map)
	var mesh_count:=mesh_rows.size()
	var expected:=151 if form=="chibi" else 90
	if mesh_count!=expected:push_error("mesh count mismatch "+str(mesh_count));quit(3);return
	var h:float=trace.height
	var yaw:=deg_to_rad(float(trace.cameraYaw))
	var dist:=h*2.45
	camera=Camera3D.new()
	root.add_child(camera)
	camera.position=Vector3(sin(yaw)*dist,h*.58,cos(yaw)*dist)
	camera.look_at(Vector3(0,h*.48,0))
	var near_plane:=.05
	var framing:=1.12 if form=="mature" else 1.
	var p0:=1./tan(deg_to_rad(17.))
	var o:=camera.global_transform.affine_inverse()*Vector3.ZERO
	var ground_ndc:=p0*o.y/(-o.z)
	var frustum_size:=2.*near_plane/p0/framing
	camera.set_frustum(frustum_size,Vector2(0,(framing-1.)*ground_ndc*frustum_size/2.),near_plane,30.)
	camera.make_current()
	if mode!="pbr":
		apply_toon()
	if mode=="spring":make_spring()
	if mode=="toon-released":
		# The generated scene owns the needed resources; release import intermediary state only.
		st=null
		doc=null
		name_map.clear()
	var vp:=root.get_viewport_rid()
	RenderingServer.viewport_set_measure_render_time(vp,true)
	var method:=RenderingServer.get_current_rendering_method()
	var driver:=RenderingServer.get_current_rendering_driver_name()
	var gpu:=RenderingServer.get_video_adapter_name()
	if method!="mobile":push_error("unexpected backend "+method+" "+driver);quit(4);return
	set_pose(0)
	for n in range(45):
		await process_frame
		await RenderingServer.frame_post_draw
	ready_time=Time.get_ticks_msec()-start_time
	mark("measured")
	var last:=Time.get_ticks_usec()
	for i in range(trace.frames.size()):
		set_pose(i)
		await process_frame
		await RenderingServer.frame_post_draw
		var now:=Time.get_ticks_usec()
		frames.append({"i":i,"phase":trace.frames[i].phase,"intervalMs":(now-last)/1000.,"cpuRenderMs":RenderingServer.viewport_get_measured_render_time_cpu(vp),"gpuRenderMs":RenderingServer.viewport_get_measured_render_time_gpu(vp),"drawCalls":RenderingServer.viewport_get_render_info(vp,RenderingServer.VIEWPORT_RENDER_INFO_TYPE_VISIBLE,RenderingServer.VIEWPORT_RENDER_INFO_DRAW_CALLS_IN_FRAME)})
		last=now
	mark("visual")
	# Re-run source sequence outside timed window for screenshots, not GPU samples.
	for i in range(trace.frames.size()):
		set_pose(i)
		await process_frame
		await RenderingServer.frame_post_draw
		if i in [24,89,132,178]:
			var image:=root.get_texture().get_image()
			image.save_png(output+"/"+sid+"-"+str(i)+".png")
	put(sid+"-report.json",{"form":form,"mode":mode,"adapter":gpu,"method":method,"driver":driver,"viewport":Array([root.size.x,root.size.y]),"window":Array([DisplayServer.window_get_size().x,DisplayServer.window_get_size().y]),"engine":Engine.get_version_info().string,"importMs":import_ms,"readyMs":ready_time,"meshCount":mesh_count,"boneCount":bone_src.size(),"materialCount":all_mats.size(),"maxSourceBonePointErrorMm":1000.*pose_error,"maxMorphError":morph_error,"frames":frames,"springEvents":spring_events,"springDelta":spring_delta,"springMaxDiffMm":1000.*spring_max})
	mark("done")
	quit()
