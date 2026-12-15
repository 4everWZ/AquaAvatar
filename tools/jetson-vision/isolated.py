"""Run inside a disposable, network-disabled GPU container. No live desktop or microphone."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request


def sample():
    mem = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
    vm = dict(line.split() for line in Path('/proc/vmstat').read_text().splitlines())
    return {**{key: int(mem[key].split()[0]) for key in ('MemAvailable', 'MemTotal')},
            **{key: int(vm[key]) for key in ('pswpin', 'pswpout', 'oom_kill')}}


def benchmark(frames):
    if len(frames) != 2 or any(not base64.b64decode(frame, validate=True).startswith(b'\x89PNG\r\n\x1a\n')
                               for frame in frames):
        raise ValueError('Expected two synthetic PNG challenges')
    endpoint = 'http://127.0.0.1:8080'
    # CUDA and the Linux file cache share physical RAM on this board.
    # Only hint eviction of the two read-only inputs of this run.
    def release_cache():
        for path in ('/model.gguf', '/projector.gguf'):
            with open(path, 'rb') as handle:
                os.posix_fadvise(handle.fileno(), 0, 0, os.POSIX_FADV_DONTNEED)

    release_cache()
    samples = [sample()]
    done = threading.Event()

    def monitor():
        while not done.wait(.25):
            samples.append(sample())

    worker = threading.Thread(target=monitor, daemon=True)
    started = time.monotonic()
    with open('/tmp/aqua-engine.log', 'w+', encoding='utf-8', errors='replace') as log:
        server = subprocess.Popen([
            os.environ.get('AQUA_LLAMA_SERVER', '/opt/llama/bin/llama-server'),
            '-m', '/model.gguf', '--mmproj', '/projector.gguf', '-ngl', '99',
            '--host', '127.0.0.1', '--port', '8080', '--ctx-size', '4096', '-np', '1',
            '--reasoning', 'off', '--no-webui', '--threads', '4', '--verbosity', '4',
            '--batch-size', '256', '--ubatch-size', '64'
        ], stdout=log, stderr=log)
        worker.start()
        try:
            while True:
                if server.poll() is not None or time.monotonic() - started > 90:
                    raise RuntimeError('Local engine failed to become ready')
                try:
                    with urllib.request.urlopen(endpoint + '/health', timeout=2) as response:
                        if response.status == 200:
                            break
                except OSError:
                    time.sleep(.15)
            release_cache()
            cold = time.monotonic() - started
            answers = []
            for frame in frames:
                data = {'messages': [{'role': 'user', 'content': [
                    {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + frame}},
                    {'type': 'text', 'text': '读取右侧彩色框内的英文单词和左侧的四位数字。仅输出这两项，用空格分隔。'}
                ]}], 'temperature': 0, 'max_tokens': 48, 'stream': False}
                req = urllib.request.Request(endpoint + '/v1/chat/completions',
                                             data=json.dumps(data).encode(),
                                             headers={'Content-Type': 'application/json'})
                begin = time.monotonic()
                with urllib.request.urlopen(req, timeout=60) as response:
                    result = json.load(response)
                answers.append({'reply': result['choices'][0]['message']['content'],
                                'elapsedMs': round(1000 * (time.monotonic() - begin))})
            samples.append(sample())
            evidence = Path(log.name).read_text(errors='replace').splitlines()
            return {'kind': 'visual-only', 'coldMs': round(cold * 1000), 'answers': answers,
                    'offload': [s.strip() for s in evidence if 'layers to GPU' in s or
                                ('CUDA0' in s and 'buffer size' in s)][:6],
                    'freeBeforeKiB': samples[0]['MemAvailable'], 'totalKiB': samples[0]['MemTotal'],
                    'minAvailableKiB': min(s['MemAvailable'] for s in samples),
                    'systemDelta': {k: samples[-1][k] - samples[0][k] for k in ('pswpin','pswpout','oom_kill')}}
        except Exception:
            log.seek(0)
            lines = log.read().splitlines()
            print('\n'.join(s[-220:] for s in lines if ' E ' in s or 'failed' in s)[-1300:] or
                  '\n'.join(lines[-6:])[-900:], file=sys.stderr)
            raise
        finally:
            done.set()
            worker.join()
            if server.poll() is None:
                server.terminate()
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
            release_cache()


if __name__ == '__main__':
    print(json.dumps(benchmark(json.load(sys.stdin)), ensure_ascii=False))
