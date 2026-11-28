// Test receiver for the pinned shared-memory protocol. Not a DirectShow client test.
using System;
using System.Diagnostics;
using System.IO.MemoryMappedFiles;
using System.Threading;

internal static class VerifyCameraBridge
{
    public static int Main(string[] args)
    {
        const int size = 1280 * 720 * 4;
        Process child = null;
        try
        {
            bool created;
            using (Mutex mutex = new Mutex(false, "UnityCapture_Mutx", out created))
            {
                if (!created) throw new Exception("A real camera client is running; close it before this test.");
                using (EventWaitHandle sent = new EventWaitHandle(false, EventResetMode.AutoReset, "UnityCapture_Sent", out created))
                {
                    if (!created) throw new Exception("A camera receiver already owns the sent event.");
                    using (MemoryMappedFile map = MemoryMappedFile.CreateNew("UnityCapture_Data", 32 + size))
                    using (MemoryMappedViewAccessor view = map.CreateViewAccessor())
                    {
                        view.Write(0, size);
                        child = Process.Start(new ProcessStartInfo(args[0]) {
                            UseShellExecute = false, CreateNoWindow = true,
                            RedirectStandardInput = true, RedirectStandardOutput = true,
                            RedirectStandardError = true
                        });
                        var ready = child.StandardOutput.ReadLineAsync();
                        if (!ready.Wait(5000) || ready.Result != "ADA_CAMERA_READY")
                            throw new Exception("Helper did not confirm readiness.");
                        byte[] frame = new byte[size];
                        for (int i = 3; i < size; i += 4) frame[i] = 255;
                        frame[0] = 17;
                        frame[size - 5120] = 93;
                        child.StandardInput.BaseStream.Write(frame, 0, size);
                        child.StandardInput.BaseStream.Flush();
                        if (!sent.WaitOne(5000)) throw new Exception("No frame received.");
                        if (view.ReadInt32(4) != 1280 || view.ReadInt32(8) != 720 ||
                            view.ReadByte(32) != 93 || view.ReadByte(32 + size - 5120) != 17 ||
                            view.ReadByte(35) != 255)
                            throw new Exception("Frame header, row order or alpha is incorrect.");
                        child.StandardInput.Close();
                        if (!child.WaitForExit(5000)) throw new Exception("Helper did not stop after EOF.");
                        if (child.ExitCode != 0 || view.ReadByte(32) != 0 || view.ReadByte(35) != 255)
                            throw new Exception("Final opaque black frame missing.");
                        Console.WriteLine("PASS: real Windows helper readiness, RGBA frame transfer, row order, black on EOF and process exit.");
                        Console.WriteLine("This synthetic receiver does not verify DirectShow client playback or Windows Camera compatibility.");
                    }
                }
            }
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
        finally {
            if (child != null) { if (!child.HasExited) child.Kill(); child.Dispose(); }
        }
    }
}
