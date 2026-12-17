using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Compiled by Windows PowerShell. Only the private helper may launch the verifier.
public static class PrivateDesktop
{
    const uint ReadObjects = 1, CreateWindow = 2, Enumerate = 64, WriteObjects = 128;
    const uint Suspended = 4, NoWindow = 0x08000000, Timeout = 258;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Startup
    {
        public int cb;
        public string reserved, desktop, title;
        public int x, y, w, h, xChars, yChars, attr, flags;
        public short show, n;
        public IntPtr reserved2, stdin, stdout, stderr;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
    delegate bool EnumWindow(IntPtr h, IntPtr state);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr sa);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool GetUserObjectInformationW(IntPtr h, int index, StringBuilder data, int size, out int needed);
    [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint tid);
    [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
    [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr h, EnumWindow callback, IntPtr state);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string path, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
        uint flags, IntPtr env, string cwd, ref Startup startup, out ProcessInfo child);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr h);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

    static string Name(IntPtr handle)
    {
        int needed;
        var value = new StringBuilder(256);
        if (handle == IntPtr.Zero || !GetUserObjectInformationW(handle, 2, value, value.Capacity * 2, out needed))
            throw new InvalidOperationException("Desktop identity unavailable.");
        return value.ToString();
    }

    static void Check(string name)
    {
        if (Name(GetThreadDesktop(GetCurrentThreadId())) != name)
            throw new InvalidOperationException("Unexpected desktop.");
        var input = OpenInputDesktop(0, false, ReadObjects);
        try
        {
            if (Name(input) == name) throw new InvalidOperationException("Input desktop rejected.");
        }
        finally { if (input != IntPtr.Zero) CloseDesktop(input); }
    }

    static ProcessInfo Start(string name, string path, string args, string cwd, uint flags)
    {
        Check(name);
        var info = new Startup { cb = Marshal.SizeOf(typeof(Startup)), desktop = @"WinSta0\" + name };
        var cmd = new StringBuilder("\"" + path + "\" " + args);
        ProcessInfo child;
        // An inherited desktop handle would take precedence over STARTUPINFO.lpDesktop.
        if (!CreateProcessW(path, cmd, IntPtr.Zero, IntPtr.Zero, false, flags | NoWindow,
                IntPtr.Zero, cwd, ref info, out child))
            throw new InvalidOperationException("Private process creation failed.");
        return child;
    }

    static void Release(ProcessInfo child)
    {
        if (WaitForSingleObject(child.process, 0) == Timeout)
        {
            TerminateProcess(child.process, 78);
            WaitForSingleObject(child.process, 3000);
        }
        CloseHandle(child.thread);
        CloseHandle(child.process);
    }

    static bool HasWindow(IntPtr desk, uint pid)
    {
        bool found = false;
        EnumDesktopWindows(desk, delegate(IntPtr h, IntPtr data) {
            uint owner;
            GetWindowThreadProcessId(h, out owner);
            if (owner == pid && IsWindowVisible(h)) found = true;
            return true;
        }, IntPtr.Zero);
        return found;
    }

    // The helper has already started on the intended desktop. Check it before
    // creating Aqua, then require both a bound GUI thread and its own visible window.
    public static int Verify(string name, string cwd, string args)
    {
        var child = Start(name, Path.Combine(cwd, "AquaAvatar.exe"), args, cwd, Suspended);
        try
        {
            var desk = GetThreadDesktop(GetCurrentThreadId());
            var assigned = GetThreadDesktop(child.tid);
            // A suspended thread may have no GUI record until it first uses user32.
            if (assigned != IntPtr.Zero && Name(assigned) != name) return 71;
            Check(name);
            if (ResumeThread(child.thread) != 1) return 71;
            bool bound = false, window = false;
            var clock = Stopwatch.StartNew();
            while (WaitForSingleObject(child.process, 40) == Timeout)
            {
                if (clock.ElapsedMilliseconds > 45000) return 72;
                if (!bound)
                {
                    var active = GetThreadDesktop(child.tid);
                    if (active == IntPtr.Zero) continue;
                    if (Name(active) != name) return 71;
                    Check(name);
                    bound = true;
                }
                if (!window) window = HasWindow(desk, child.pid);
            }
            if (!bound || !window) return 73;
            uint code;
            if (!GetExitCodeProcess(child.process, out code) || code > 1) return 74;
            return (int)code;
        }
        finally { Release(child); }
    }

    public static int Run(string script, string cwd, string run, string package, string scenario)
    {
        if (!Name(GetProcessWindowStation()).Equals("WinSta0", StringComparison.OrdinalIgnoreCase)) return 75;
        var name = "AquaQA_" + Guid.NewGuid().ToString("N");
        var access = ReadObjects | CreateWindow | Enumerate | WriteObjects;
        var desk = CreateDesktopW(name, IntPtr.Zero, IntPtr.Zero, 0, access, IntPtr.Zero);
        if (desk == IntPtr.Zero) return 75;
        try
        {
            if (Name(desk) != name) return 75;
            int result = 76;
            // Never rebind the interactive thread that invoked PowerShell.
            var worker = new Thread(new ThreadStart(delegate {
                try
                {
                    if (!SetThreadDesktop(desk)) return;
                    var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
                    var args = "-NoProfile -NonInteractive -File \"" + script + "\" -RunName " + run
                        + " -Package " + package + " -PrivateDesktop " + name + " -Scenario " + scenario;
                    var helper = Start(name, shell, args, cwd, 0);
                    try
                    {
                        uint code;
                        if (WaitForSingleObject(helper.process, 65000) == 0 && GetExitCodeProcess(helper.process, out code))
                            result = (int)code;
                    }
                    finally { Release(helper); }
                }
                catch (InvalidOperationException) { result = 76; }
            }));
            worker.Start();
            worker.Join();
            return result;
        }
        finally { CloseDesktop(desk); }
    }
}
