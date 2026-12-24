extends SceneTree

func _initialize():
	call_deferred("run")

func run():
	var args := OS.get_cmdline_user_args()
	var path := args[0]
	var state := GLTFState.new()
	var doc := GLTFDocument.new()
	var err := doc.append_from_file(path, state)
	if err != OK:
		print("GLTF import failed: ", err)
		quit(2)
		return
	var scene := doc.generate_scene(state)
	root.add_child(scene)
	var rows := []
	for gltf_skel in state.get_skeletons():
		var sk: Skeleton3D = gltf_skel.get_godot_skeleton()
		var bones := []
		for i in range(sk.get_bone_count()):
			bones.append({"name":str(sk.get_bone_name(i)),"parent":sk.get_bone_parent(i),"rest":str(sk.get_bone_rest(i)),"global_rest":str(sk.get_bone_global_rest(i))})
		rows.append({"name":str(sk.name),"global":str(sk.global_transform),"bones":bones,"joints":Array(gltf_skel.joints),"roots":Array(gltf_skel.roots)})
	var nn := []
	for i in range(state.get_nodes().size()):
		var gn := state.get_nodes()[i]
		var sn := state.get_scene_node(i)
		nn.append({"index":i,"name":str(gn.resource_name),"original":str(gn.original_name),"skeleton":gn.skeleton,"mesh":gn.mesh,"parent":gn.parent,"sceneNode":str(sn.name) if sn else null,"sceneType":str(sn.get_class()) if sn else null})
	var out := FileAccess.open(args[1],FileAccess.WRITE)
	out.store_string(JSON.stringify({"bones":rows,"nodes":nn,"meshes":state.get_meshes().size(),"skins":state.get_skins().size(),"materials":state.get_materials().size(),"driver":RenderingServer.get_current_rendering_driver_name(),"method":RenderingServer.get_current_rendering_method()}, "\t"))
	out.close()
	quit()
