# Local speech worker. Only accepts in-memory PCM, never opens a microphone.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

// Track just our own waveOut handle. System volume and other apps are untouched.
public sealed class FixtureOutput : IDisposable {
    [StructLayout(LayoutKind.Sequential, Pack=2)]
    struct Format {
        public ushort tag, channels;
        public uint rate, bytesPerSecond;
        public ushort align, bits, extra;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Header {
        public IntPtr data;
        public uint bytes, recorded;
        public IntPtr user;
        public uint flags, loops;
        public IntPtr next, reserved;
    }
    [StructLayout(LayoutKind.Sequential, Size=12)]
    struct Time { public uint type, samples; }

    [DllImport("winmm.dll")] static extern uint waveOutOpen(out IntPtr h, uint id, ref Format f, IntPtr callback, IntPtr user, uint flags);
    [DllImport("winmm.dll")] static extern uint waveOutPrepareHeader(IntPtr h, IntPtr header, int size);
    [DllImport("winmm.dll")] static extern uint waveOutWrite(IntPtr h, IntPtr header, int size);
    [DllImport("winmm.dll")] static extern uint waveOutGetPosition(IntPtr h, ref Time time, int size);
    [DllImport("winmm.dll")] static extern uint waveOutReset(IntPtr h);
    [DllImport("winmm.dll")] static extern uint waveOutUnprepareHeader(IntPtr h, IntPtr header, int size);
    [DllImport("winmm.dll")] static extern uint waveOutClose(IntPtr h);
    IntPtr handle, header, data;
    bool prepared;
    int size = Marshal.SizeOf(typeof(Header));

    static void Check(uint code) {
        if (code != 0) throw new InvalidOperationException("Audio output unavailable");
    }
    public void Start(byte[] pcm) {
        if (handle != IntPtr.Zero || pcm.Length == 0 || pcm.Length % 2 != 0) throw new InvalidOperationException();
        Format f = new Format { tag=1, channels=1, rate=24000, bytesPerSecond=48000, align=2, bits=16 };
        Check(waveOutOpen(out handle, uint.MaxValue, ref f, IntPtr.Zero, IntPtr.Zero, 0));
        data = Marshal.AllocHGlobal(pcm.Length);
        Marshal.Copy(pcm, 0, data, pcm.Length);
        header = Marshal.AllocHGlobal(size);
        Marshal.StructureToPtr(new Header { data=data, bytes=(uint)pcm.Length }, header, false);
        Check(waveOutPrepareHeader(handle, header, size));
        prepared = true;
        Check(waveOutWrite(handle, header, size));
    }
    public uint Position() {
        Time time = new Time { type=2 }; // TIME_SAMPLES
        Check(waveOutGetPosition(handle, ref time, Marshal.SizeOf(typeof(Time))));
        if (time.type != 2) throw new InvalidOperationException("No sample clock");
        return time.samples;
    }
    public void Dispose() {
        if (handle == IntPtr.Zero) return;
        Check(waveOutReset(handle));
        if (prepared) Check(waveOutUnprepareHeader(handle, header, size));
        Check(waveOutClose(handle));
        Marshal.FreeHGlobal(header);
        Marshal.FreeHGlobal(data);
        handle = header = data = IntPtr.Zero;
        prepared = false;
    }
}
'@

$output = [FixtureOutput]::new()
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$culture = [Globalization.CultureInfo]::GetCultureInfo('zh-CN')
$voice = $synth.GetInstalledVoices($culture) | Where-Object Enabled | Select-Object -First 1
if (-not $voice) { throw 'Chinese voice required' }
$synth.SelectVoice($voice.VoiceInfo.Name)
$format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(24000, 16, 1)
$inputFormat = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, 16, 1)
$asr = [System.Speech.Recognition.SpeechRecognitionEngine]::new($culture)
try {
    while (($line = [Console]::ReadLine()) -ne $null) {
        $request = ConvertFrom-Json -InputObject $line
        $reply = @{}
        switch ($request.op) {
            'ready' { $reply.ready = $true }
            'init' {
                if ($request.dictation) {
                    $asr.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
                } else {
                    $choices = [System.Speech.Recognition.Choices]::new([string[]] $request.phrases)
                    $builder = [System.Speech.Recognition.GrammarBuilder]::new()
                    $builder.Culture = $culture
                    $builder.Append($choices)
                    $asr.LoadGrammar([System.Speech.Recognition.Grammar]::new($builder))
                }
                $reply.ready = $true
            }
            'tts' {
                $stream = [IO.MemoryStream]::new()
                try {
                    $target = if ($request.fixture) { $inputFormat } else { $format }
                    $synth.SetOutputToAudioStream($stream, $target)
                    $synth.Speak([string] $request.text)
                    $reply.pcm = [Convert]::ToBase64String($stream.ToArray())
                } finally {
                    $synth.SetOutputToNull()
                    $stream.Dispose()
                }
            }
            'recognize' {
                $stream = [IO.MemoryStream]::new([Convert]::FromBase64String($request.pcm))
                try {
                    $asr.SetInputToAudioStream($stream, $inputFormat)
                    $heard = $asr.Recognize()
                    $reply.text = [string] $heard.Text
                } finally {
                    $asr.SetInputToNull()
                    $stream.Dispose()
                }
            }
            'play' { $output.Start([Convert]::FromBase64String($request.pcm)) }
            'position' { $reply.samples = $output.Position() }
            'stop' {
                $reply.samples = $output.Position()
                $output.Dispose()
            }
            default { throw 'Bad fixture operation' }
        }
        [Console]::WriteLine((ConvertTo-Json -InputObject $reply -Compress))
    }
} finally {
    $output.Dispose()
    $synth.Dispose()
    $asr.Dispose()
}
