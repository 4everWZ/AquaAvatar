"""Encode and verify the bounded actual-draw desk evidence movie."""
import json
import shutil
from pathlib import Path

def verify_desk_video(profile,report):
    vf=report.get('videoFrames',[]);n=len(vf)
    if report.get('videoFps')!=15 or report.get('simulationHz')!=60 or not 30<=n<=160 or any(f['tick']!=i*4 or f['foreground']<=0 or (i and f['frameId']<=vf[i-1]['frameId']) for i,f in enumerate(vf)) or not {'idle','approach','held','egress'}<={f['phase'] for f in vf} or vf[-1]['phase']!='idle':raise RuntimeError('Missing real actual-drawn simulation tick video frames')
    if any(not (Path(profile)/f'own-desk-frame-{i:03}.png').is_file() for i in range(n)):raise RuntimeError('Missing bounded private video image frames')
    import subprocess
    ffmpeg,ffprobe=shutil.which('ffmpeg'),shutil.which('ffprobe')
    if not ffmpeg or not ffprobe:raise RuntimeError('ffmpeg and ffprobe required for private actual-action playback')
    movie=Path(profile)/'Aqua-own-desk.mp4'
    subprocess.run([ffmpeg,'-hide_banner','-loglevel','error','-y','-framerate','15','-start_number','0','-i',str(Path(profile)/'own-desk-frame-%03d.png'),'-frames:v',str(n),'-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',str(movie)],check=True,timeout=120)
    info=json.loads(subprocess.check_output([ffprobe,'-v','error','-count_frames','-show_streams','-show_format','-of','json',str(movie)],timeout=30));stream=info['streams'][0]
    if len(info['streams'])!=1 or stream['codec_type']!='video' or (stream['width'],stream['height'])!=(640,520) or stream['avg_frame_rate']!='15/1' or int(stream['nb_read_frames'])!=n or abs(float(info['format']['duration'])-n/15)>.12:raise RuntimeError('Encoded playback does not match actual simulation ticks')
    report['videoProbe']={'frames':n,'fps':15,'width':640,'height':520,'durationSeconds':float(info['format']['duration'])}
    return movie
