# Isolated Godot renderer comparison (local research branch)

This study does not replace the current desktop. No models, images, private traces, executable or generated artifacts belong in Git. Use one private ignored output directory and authorized local tools. The approved GLBs must be the exact pair used to measure the current package.

One tool only: Godot 4.5.1 standard Windows x64 portable. Official archive https://godotengine.org/download/archive/4.5.1-stable/ . Verify ZIP SHA256 defccc78669e644861b4247626b01ae362cd9f23975edf19c8bfd2eb1f6a1783 and length 76,685,794 bytes before extracting privately. Existing local Node24, Python+NumPy+Pillow, Edge hardware ANGLE and Aqua's tracked private-desktop/Job helpers are used. No .NET or export templates.

From the source folder (or pass its path), run:

    python study.py prepare --models <private-current-model-folder> --work <empty-private-study-folder>
    python study.py godot --work <study-folder> --form chibi --mode pbr --godot <verified-exe>
    python study.py godot --work <study-folder> --form chibi --mode toon --godot <verified-exe>
    python study.py godot --work <study-folder> --form chibi --mode toon-released --godot <verified-exe>
    python study.py godot --work <study-folder> --form chibi --mode spring --godot <verified-exe>
    python study.py godot --work <study-folder> --form mature --mode pbr --godot <verified-exe>
    python study.py godot --work <study-folder> --form mature --mode toon --godot <verified-exe>
    python study.py webgl --work <study-folder> --form chibi --models <private-model-folder> --browser <Edge-exe>
    python study.py webgl --work <study-folder> --form mature --models <private-model-folder> --browser <Edge-exe>
    python study.py summarize --work <study-folder>

Repository discovered via Git, override --repo. Default --models is repo/.local/deliveries/current/models; fresh checkout without authorized assets gives a direct error. Default --work is repo/.local/reviews/godot-figure-comparison; choose an empty new folder so prior receipts remain immutable. Browser executable can be selected explicitly or found in PATH / Windows Edge install. The runner never downloads Godot or begins any other action. Use --commit to choose exact shipped source; the measured default was 679fb89. No action means no tests/launch.

Preparation reproduces actual Aqua motion engine turn/touch acceptance and advances 60 Hz, takes 30 Hz matched samples; camera and both derived image/morph sources are preserved. Godot's standard GLTF importer fails on valid original JPEGs directly (direct Godot Image.load_jpg_from_buffer returns ERR_PARSE_ERROR=43 on a source image Pillow decodes). The lossless local PNG decode transport only changes image representation, verified RGB samples; browser ICC/JPEG decoders can differ. Original GLBs are unchanged. Godot Mobile draws native Vulkan 400x400; one limited Q hair-chain SpringBone candidate is an explicitly different deformation and not a Y-tail/contact owner (turn discrepancy, restart jump). Body pose and morph parity are recorded. The PBR baseline shows the import/lighting result, the single NPR shader preserves source albedo/material alpha/cull and is explicitly compared, not automatically promoted. Classic raw source paint is used in both renderers; current Q approved display-only hair overlay and M seated chart not applied.

Godot and WebGL processing jobs are sequential and private non-input Windows desktop; actual matched 400 px, one 6s(180 draw) steady sample per case after warmup. WebGL exact shipped source shader, real GPU ANGLE/D3D11 via Edge drawing host, not reconstructed Tauri; renderer matrix hook only used in private replay and production morph quantized cache remains. CPU whole-process measured separately from Godot viewport CPU render or WebGL submit duration. Godot viewport GPU time and WebGL elapsed command query have different inclusion scopes. Not present time, power or Orin/co-residency proof. See [measured results and the backend decision](RESULTS.md). Private captures and raw reports stay out of Git.
