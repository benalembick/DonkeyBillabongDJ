param([string]$Out, [int]$Secs = 30)
# Read-only WASAPI shared-mode LOOPBACK recorder of the default render endpoint (captures what the audio engine mixes for the speakers). Changes no device/routing/volume setting.
Add-Type -TypeDefinition @"
using System; using System.IO; using System.Runtime.InteropServices; using System.Diagnostics; using System.Text;
public static class WL {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { int EnumAudioEndpoints(int f, int m, out IntPtr d); int GetDefaultAudioEndpoint(int f, int r, out IMMDevice e); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioClient {
    int Initialize(int mode, int flags, long dur, long per, IntPtr fmt, IntPtr guid); int GetBufferSize(out uint n); int GetStreamLatency(out long l); int GetCurrentPadding(out uint p);
    int IsFormatSupported(int m, IntPtr f, out IntPtr c); int GetMixFormat(out IntPtr f); int GetDevicePeriod(out long d, out long m); int Start(); int Stop(); int Reset(); int SetEventHandle(IntPtr h);
    int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioCaptureClient { int GetBuffer(out IntPtr d, out uint n, out uint flags, out ulong dev, out ulong qpc); int ReleaseBuffer(uint n); int GetNextPacketSize(out uint n); }
  public static string Run(string outPath, int secs) {
    var en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCo()); IMMDevice dev; Marshal.ThrowExceptionForHR(en.GetDefaultAudioEndpoint(0, 0, out dev));
    Guid ac = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"); object o; Marshal.ThrowExceptionForHR(dev.Activate(ref ac, 23, IntPtr.Zero, out o)); var cl = (IAudioClient)o;
    IntPtr fmt; Marshal.ThrowExceptionForHR(cl.GetMixFormat(out fmt));
    int tag = Marshal.ReadInt16(fmt, 0), ch = Marshal.ReadInt16(fmt, 2), sr = Marshal.ReadInt32(fmt, 4), bits = Marshal.ReadInt16(fmt, 14);
    Marshal.ThrowExceptionForHR(cl.Initialize(0, 0x00020000, 10000000L, 0, fmt, IntPtr.Zero));
    Guid cg = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"); object o2; Marshal.ThrowExceptionForHR(cl.GetService(ref cg, out o2)); var cc = (IAudioCaptureClient)o2;
    var fs = new FileStream(outPath, FileMode.Create); var pk = new StreamWriter(outPath + ".packets.csv"); pk.WriteLine("epochMs,frames,flags,devPos");
    long epoch0 = (long)(DateTime.UtcNow - new DateTime(1970,1,1)).TotalMilliseconds; var sw = Stopwatch.StartNew();
    Marshal.ThrowExceptionForHR(cl.Start()); long frames = 0, silent = 0, disc = 0, packets = 0; float peak = 0;
    while (sw.Elapsed.TotalSeconds < secs) {
      uint n; cc.GetNextPacketSize(out n);
      while (n > 0) {
        IntPtr d; uint fr, fl; ulong dp, q; cc.GetBuffer(out d, out fr, out fl, out dp, out q);
        long ep = epoch0 + sw.ElapsedMilliseconds; pk.WriteLine(ep + "," + fr + "," + fl + "," + dp);
        byte[] buf = new byte[fr * 8]; // always stereo f32 out
        if ((fl & 2) == 0 && bits == 32) { float[] fa = new float[fr * ch]; Marshal.Copy(d, fa, 0, (int)(fr * ch)); float[] st = new float[fr * 2]; for (int i = 0; i < fr; i++) { float l = fa[i*ch], r = ch > 1 ? fa[i*ch+1] : l; st[2*i] = l; st[2*i+1] = r; float a2 = Math.Abs(l); if (a2 > peak) peak = a2; } Buffer.BlockCopy(st, 0, buf, 0, buf.Length); }
        else silent++;
        if ((fl & 1) != 0) disc++;
        fs.Write(buf, 0, buf.Length); frames += fr; packets++; cc.ReleaseBuffer(fr); cc.GetNextPacketSize(out n);
      }
      System.Threading.Thread.Sleep(4);
    }
    cl.Stop(); fs.Close(); pk.Close();
    string meta = "{\"startEpochMs\":" + epoch0 + ",\"sampleRate\":" + sr + ",\"mixChannels\":" + ch + ",\"mixBits\":" + bits + ",\"mixTag\":" + tag + ",\"frames\":" + frames + ",\"packets\":" + packets + ",\"silentPackets\":" + silent + ",\"discontinuityPackets\":" + disc + ",\"peak\":" + peak.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"note\":\"startEpochMs is when recording began; per-packet times are in the csv (GetBuffer call time, +-5 ms)\"}";
    File.WriteAllText(outPath + ".meta.json", meta); return meta;
  }
  static byte[] ReadBytes(IntPtr p, int off) { byte[] b = new byte[4]; Marshal.Copy(IntPtr.Add(p, off), b, 0, 4); return b; }
}
"@
[WL]::Run($Out, $Secs)
