// Ada PhoneCam managed sender for the pinned UnityCapture shared-memory protocol.
// Protocol reference: UnityCapture Source/shared.inl, Bernhard Schelling (2018),
// based on UnityCam, Yamen Saraiji (2016). See docs/NATIVE-CAMERA.md.
using System;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Threading;
using Microsoft.Win32;

internal static class AdaCameraBridge
{
    const int Width = 1280;
    const int Height = 720;
    const int RowBytes = Width * 4;
    const int FrameBytes = RowBytes * Height;
    const int HeaderBytes = 32;

    static bool Installed()
    {
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            "AdaPhoneCam", "CameraFilter");
        string guid = "{5C2CD55C-92AD-4999-8666-912BD3E70010}";
        using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
        using (RegistryKey key = machine.OpenSubKey(@"SOFTWARE\Classes\CLSID\" + guid + @"\InprocServer32"))
        using (RegistryKey device = machine.OpenSubKey(@"SOFTWARE\Classes\CLSID\{860BB310-5D01-11D0-BD3B-00A0C911CE86}\Instance\" + guid))
        {
            return key != null && device != null &&
                String.Equals((string)key.GetValue(""), Path.Combine(root, "UnityCaptureFilter64.dll"), StringComparison.OrdinalIgnoreCase) &&
                String.Equals((string)device.GetValue("FriendlyName"), "Ada PhoneCam", StringComparison.Ordinal);
        }
    }

    static bool ReadFrame(Stream input, byte[] data)
    {
        int offset = 0;
        while (offset < data.Length)
        {
            int count = input.Read(data, offset, data.Length - offset);
            if (count == 0) return false;
            offset += count;
        }
        return true;
    }

    static void SendFrame(byte[] frame, byte[] flipped, EventWaitHandle want)
    {
        try
        {
            using (Mutex mutex = Mutex.OpenExisting("UnityCapture_Mutx"))
            using (EventWaitHandle sent = EventWaitHandle.OpenExisting("UnityCapture_Sent"))
            using (MemoryMappedFile map = MemoryMappedFile.OpenExisting("UnityCapture_Data", MemoryMappedFileRights.ReadWrite))
            using (MemoryMappedViewAccessor view = map.CreateViewAccessor(0, HeaderBytes + FrameBytes, MemoryMappedFileAccess.ReadWrite))
            {
                bool locked = false;
                try
                {
                    try { locked = mutex.WaitOne(50); }
                    catch (AbandonedMutexException) { locked = true; }
                    if (!locked || view.ReadUInt32(0) < FrameBytes) return;
                    view.Write(4, Width);
                    view.Write(8, Height);
                    view.Write(12, Width); // stride in pixels
                    view.Write(16, 0); // 8-bit RGBA
                    view.Write(20, 1); // allow receiver-side resizing
                    view.Write(24, 0); // no mirror
                    view.Write(28, 500); // stale sender timeout in ms
                    // Browser RGBA is top-down; DirectShow filter expects bottom-up.
                    for (int y = 0; y < Height; y++)
                        Buffer.BlockCopy(frame, y * RowBytes, flipped, (Height - 1 - y) * RowBytes, RowBytes);
                    view.WriteArray(HeaderBytes, flipped, 0, FrameBytes);
                }
                finally { if (locked) mutex.ReleaseMutex(); }
                sent.Set();
                want.WaitOne(0);
            }
        }
        catch (WaitHandleCannotBeOpenedException) { } // No receiving client yet.
        catch (FileNotFoundException) { } // Receiver has not created its mapping yet.
    }

    public static int Main()
    {
        try
        {
            if (!Environment.Is64BitProcess || !Installed())
                throw new InvalidOperationException("Install the Ada camera filter using Native-Camera.cmd Install.");
            bool created;
            using (Mutex single = new Mutex(true, @"Local\AdaPhoneCam.ManagedSender", out created))
            {
                if (!created) throw new InvalidOperationException("An Ada camera helper is already running.");
                try
                {
                    using (EventWaitHandle want = new EventWaitHandle(false, EventResetMode.AutoReset, "UnityCapture_Want"))
                    using (Stream input = Console.OpenStandardInput())
                    {
                        byte[] frame = new byte[FrameBytes];
                        byte[] flipped = new byte[FrameBytes];
                        Console.Out.Write("ADA_CAMERA_READY\n");
                        Console.Out.Flush();
                        while (ReadFrame(input, frame)) SendFrame(frame, flipped, want);
                        Array.Clear(frame, 0, frame.Length);
                        for (int i = 3; i < frame.Length; i += 4) frame[i] = 255;
                        SendFrame(frame, flipped, want);
                    }
                }
                finally { single.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
