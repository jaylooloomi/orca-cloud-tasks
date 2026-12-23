// Plays the "node" that a version manager puts on PATH. Like Volta's, it starts the real Node (REAL_NODE)
// through cmd.exe and first puts a folder of its own (PATH_FIRST) in front of PATH. Every start also
// notes in WINDOW_LOG whether the console it runs in can be seen; with --window it does nothing else.
// The tests compile this as node.exe.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

static class NodeShim
{
    [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);

    static int Main(string[] args)
    {
        var seen = IsWindowVisible(GetConsoleWindow()) ? "visible" : "hidden";
        File.AppendAllText(Environment.GetEnvironmentVariable("WINDOW_LOG"), seen + "\n");
        if (args.Length == 1 && args[0] == "--window") return 0;
        var first = Environment.GetEnvironmentVariable("PATH_FIRST");
        if (first != null) Environment.SetEnvironmentVariable("PATH", first + ";" + Environment.GetEnvironmentVariable("PATH"));
        var command = new[] { Environment.GetEnvironmentVariable("REAL_NODE") }.Concat(args).Select(a => "\"" + a + "\"");
        var node = Process.Start(new ProcessStartInfo("cmd.exe", "/C \"" + string.Join(" ", command) + "\"") { UseShellExecute = false });
        node.WaitForExit();
        return node.ExitCode;
    }
}
