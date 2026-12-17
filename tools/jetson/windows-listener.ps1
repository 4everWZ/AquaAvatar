# One process per interactive call. No audio files, invocation arguments or
# microphone access until the parent confirms consent for this call over stdin.
$ErrorActionPreference = 'Stop'
if (-not [Console]::IsInputRedirected) { throw 'Launch the interactive voice console' }
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Speech.Recognition;
using System.Text;
using System.Threading;
using Microsoft.Win32;

public static class CallListener {
    static readonly ManualResetEvent Stop = new ManualResetEvent(false);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern bool GetUserObjectInformation(IntPtr handle, int index, StringBuilder name, int bytes, out int needed);
    static bool Accessible() {
        IntPtr desktop = OpenInputDesktop(0, false, 1); // DESKTOP_READOBJECTS
        if (desktop == IntPtr.Zero) return false;
        try {
            var name = new StringBuilder(128);
            int required;
            return GetUserObjectInformation(desktop, 2, name, name.Capacity * 2, out required)
                && string.Equals(name.ToString(), "Default", StringComparison.OrdinalIgnoreCase);
        } finally { CloseDesktop(desktop); }
    }
    static void Changed(object sender, SessionSwitchEventArgs e) {
        if (e.Reason == SessionSwitchReason.SessionLock ||
            e.Reason == SessionSwitchReason.SessionLogoff ||
            e.Reason == SessionSwitchReason.ConsoleDisconnect ||
            e.Reason == SessionSwitchReason.RemoteDisconnect) Stop.Set();
    }
    static void Power(object sender, PowerModeChangedEventArgs e) {
        if (e.Mode == PowerModes.Suspend) Stop.Set();
    }
    public static void Run() {
        using (var speech = new SpeechRecognitionEngine(new System.Globalization.CultureInfo("zh-CN"))) {
            speech.LoadGrammar(new DictationGrammar());
            SystemEvents.SessionSwitch += Changed;
            SystemEvents.PowerModeChanged += Power;
            try {
                Console.WriteLine("prepared");
                // Tag the turn at onset. A final dictation result may
                // arrive after playback or an explicit cancellation.
                speech.SpeechDetected += delegate {
                    if (!Stop.WaitOne(0) && Accessible()) Console.WriteLine("onset");
                };
                speech.SpeechRecognitionRejected += delegate {
                    if (!Stop.WaitOne(0)) Console.WriteLine("rejected");
                };
                speech.SpeechRecognized += delegate(object sender, SpeechRecognizedEventArgs e) {
                    if (!Stop.WaitOne(0) && Accessible())
                        Console.WriteLine("speech:" + Convert.ToBase64String(Encoding.UTF8.GetBytes(e.Result.Text)));
                };
                speech.RecognizeCompleted += delegate { Stop.Set(); };
                string request = Console.ReadLine();
                if (String.IsNullOrEmpty(request) || Stop.WaitOne(0)) return;
                if (request.StartsWith("synthetic:", StringComparison.Ordinal)) {
                    var format = new System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,
                        System.Speech.AudioFormat.AudioBitsPerSample.Sixteen,
                        System.Speech.AudioFormat.AudioChannel.Mono);
                    using (var audio = new System.IO.MemoryStream(Convert.FromBase64String(request.Substring(10)))) {
                        speech.SetInputToAudioStream(audio, format);
                        speech.RecognizeAsync(RecognizeMode.Multiple);
                        if (!Stop.WaitOne(10000)) speech.RecognizeAsyncCancel();
                    }
                    return;
                }
                if (request != "consented-one-call" || !Accessible()) return;
                using (var owner = new Mutex(false, @"Local\AquaAvatar-Voice-Call")) {
                    if (!owner.WaitOne(0)) return;
                    try {
                        ThreadPool.QueueUserWorkItem(delegate {
                            Console.ReadLine(); // hangup command or parent EOF
                            Stop.Set();
                        });
                        speech.SetInputToDefaultAudioDevice();
                        speech.RecognizeAsync(RecognizeMode.Multiple);
                        Console.WriteLine("listening");
                        while (!Stop.WaitOne(250) && Accessible()) {}
                        Stop.Set();
                        Console.WriteLine("ended");
                        speech.RecognizeAsyncCancel();
                    } finally {
                        owner.ReleaseMutex();
                    }
                }
            } finally {
                SystemEvents.SessionSwitch -= Changed;
                SystemEvents.PowerModeChanged -= Power;
            }
        }
    }
}
'@
[CallListener]::Run()
