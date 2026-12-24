extends SceneTree
func _initialize():
	var image := Image.new()
	var b := FileAccess.get_file_as_bytes(OS.get_cmdline_user_args()[0])
	var err := image.load_jpg_from_buffer(b)
	print("direct jpeg bytes=",b.size()," err=",err," size=",image.get_size())
	quit()
