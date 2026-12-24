extends SceneTree
func _initialize():
	call_deferred("run")
func visit(node: Node, result: Array):
	if node is MeshInstance3D:
		var m := node as MeshInstance3D
		var names := []
		var mats := []
		for i in m.get_blend_shape_count():
			names.append(str(m.mesh.get_blend_shape_name(i)))
		for i in m.mesh.get_surface_count():
			var mat:=m.mesh.surface_get_material(i)
			mats.append({"name":str(mat.resource_name) if mat else null,"tex":bool(mat is BaseMaterial3D and mat.albedo_texture!=null),"alpha":int(mat.transparency) if mat is BaseMaterial3D else null})
		result.append({"name":str(m.name),"resource":str(m.mesh.resource_name),"path":str(m.get_path()),"skin":str(m.skin) if m.skin else null,"blendNames":names,"material":mats})
	for child in node.get_children():
		visit(child,result)
func run():
	var a:=OS.get_cmdline_user_args()
	var d:=GLTFDocument.new()
	var s:=GLTFState.new()
	var err:=d.append_from_file(a[0],s)
	if err!=OK:
		print("import failed ",err);quit(2);return
	var sc:=d.generate_scene(s)
	root.add_child(sc)
	var rows:=[]
	visit(sc,rows)
	var skels:=[]
	for g in s.get_skeletons():
		var sk:=g.get_godot_skeleton()
		var names:=[]
		for i in sk.get_bone_count():
			names.append(str(sk.get_bone_name(i)))
		skels.append({"bones":names,"joints":Array(g.joints)})
	var result:=FileAccess.open(a[1],FileAccess.WRITE)
	result.store_string(JSON.stringify({"meshNodes":rows,"skeletons":skels,"images":s.get_images().size(),"validImages":s.get_images().filter(func(img):return img!=null).size()}))
	quit()
