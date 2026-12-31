# FineDesk Windows input helper.
# Reads JSON lines on stdin and writes JSON lines on stdout.
# Injects mouse and keyboard only when the interactive desktop is the local
# Default desktop. Lock screen, UAC, and credential fields stay local.

$ErrorActionPreference = "Stop"
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class FineDeskNative {
  public const uint DESKTOP_READOBJECTS = 0x0001;
  public const int UOI_NAME = 2;
  public const int SM_CXSCREEN = 0;
  public const int SM_CYSCREEN = 1;
  public const uint INPUT_MOUSE = 0;
  public const uint INPUT_KEYBOARD = 1;
  public const uint MOUSEEVENTF_MOVE = 0x0001;
  public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const uint MOUSEEVENTF_LEFTUP = 0x0004;
  public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  public const uint MOUSEEVENTF_WHEEL = 0x0800;
  public const uint MOUSEEVENTF_HWHEEL = 0x01000;
  public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
  public const uint KEYEVENTF_KEYUP = 0x0002;
  public const uint KEYEVENTF_UNICODE = 0x0004;
  public const int GWL_STYLE = -16;
  public const int ES_PASSWORD = 0x0020;
  public const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left; public int Top; public int Right; public int Bottom;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct GUITHREADINFO {
    public int cbSize;
    public int flags;
    public IntPtr hwndActive;
    public IntPtr hwndFocus;
    public IntPtr hwndCapture;
    public IntPtr hwndMenuOwner;
    public IntPtr hwndMoveSize;
    public IntPtr hwndCaret;
    public RECT rcCaret;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion U;
  }

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool CloseDesktop(IntPtr hDesktop);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, StringBuilder pvInfo, uint nLength, out uint lpnLengthNeeded);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint idThread, ref GUITHREADINFO info);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern short VkKeyScan(char ch);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr hObject);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool QueryFullProcessImageName(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);

  public static readonly HashSet<string> BlockedProcesses = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
    "LogonUI.exe", "consent.exe", "CredentialUIBroker.exe", "winlogon.exe", "LockApp.exe", "wininit.exe"
  };

  public static string DesktopName() {
    IntPtr desk = OpenInputDesktop(0, false, DESKTOP_READOBJECTS);
    if (desk == IntPtr.Zero) {
      return "";
    }
    try {
      StringBuilder name = new StringBuilder(256);
      uint needed;
      if (!GetUserObjectInformation(desk, UOI_NAME, name, (uint)(name.Capacity * 2), out needed)) {
        return "";
      }
      return name.ToString();
    } finally {
      CloseDesktop(desk);
    }
  }

  public static string ProcessName(IntPtr hwnd) {
    uint pid;
    GetWindowThreadProcessId(hwnd, out pid);
    if (pid == 0) return "";
    IntPtr handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (handle == IntPtr.Zero) return "";
    try {
      StringBuilder path = new StringBuilder(1024);
      int size = path.Capacity;
      if (!QueryFullProcessImageName(handle, 0, path, ref size)) return "";
      string full = path.ToString();
      int slash = Math.Max(full.LastIndexOf('\\'), full.LastIndexOf('/'));
      return slash >= 0 ? full.Substring(slash + 1) : full;
    } finally {
      CloseHandle(handle);
    }
  }

  public static string ClassName(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return "";
    StringBuilder name = new StringBuilder(256);
    GetClassName(hwnd, name, name.Capacity);
    return name.ToString();
  }

  public static IntPtr FocusedWindow() {
    IntPtr foreground = GetForegroundWindow();
    if (foreground == IntPtr.Zero) return IntPtr.Zero;
    uint pid;
    uint thread = GetWindowThreadProcessId(foreground, out pid);
    GUITHREADINFO info = new GUITHREADINFO();
    info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    if (GetGUIThreadInfo(thread, ref info) && info.hwndFocus != IntPtr.Zero) {
      return info.hwndFocus;
    }
    return foreground;
  }

  public static bool IsPasswordWindow(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return false;
    string cls = ClassName(hwnd);
    if (cls.IndexOf("Password", StringComparison.OrdinalIgnoreCase) >= 0) return true;
    if (cls.IndexOf("Credential", StringComparison.OrdinalIgnoreCase) >= 0) return true;
    int style = GetWindowLong(hwnd, GWL_STYLE);
    if ((style & ES_PASSWORD) == ES_PASSWORD &&
        (cls.Equals("Edit", StringComparison.OrdinalIgnoreCase) || cls.IndexOf("Edit", StringComparison.OrdinalIgnoreCase) >= 0)) {
      return true;
    }
    return false;
  }

  public static Dictionary<string, object> Probe() {
    var result = new Dictionary<string, object>();
    int width = Math.Max(1, GetSystemMetrics(SM_CXSCREEN));
    int height = Math.Max(1, GetSystemMetrics(SM_CYSCREEN));
    result["width"] = width;
    result["height"] = height;
    string desktop = DesktopName();
    result["desktop"] = desktop;
    if (string.IsNullOrEmpty(desktop) || !desktop.Equals("Default", StringComparison.OrdinalIgnoreCase)) {
      result["allowed"] = false;
      result["reason"] = string.IsNullOrEmpty(desktop) ? "lock_screen" : "secure_desktop";
      result["credentialField"] = true;
      return result;
    }
    IntPtr foreground = GetForegroundWindow();
    string process = ProcessName(foreground);
    result["process"] = process;
    if (BlockedProcesses.Contains(process)) {
      result["allowed"] = false;
      result["reason"] = process.Equals("consent.exe", StringComparison.OrdinalIgnoreCase) ? "uac" : "credential_ui";
      result["credentialField"] = true;
      return result;
    }
    IntPtr focus = FocusedWindow();
    string focusClass = ClassName(focus);
    result["focusClass"] = focusClass;
    bool credential = IsPasswordWindow(focus) || IsPasswordWindow(foreground);
    result["credentialField"] = credential;
    result["allowed"] = true;
    result["reason"] = credential ? "credential_field" : "ok";
    return result;
  }

  static INPUT Mouse(uint flags, uint data) {
    INPUT input = new INPUT();
    input.type = INPUT_MOUSE;
    input.U.mi.dwFlags = flags;
    input.U.mi.mouseData = data;
    return input;
  }

  static INPUT Key(ushort vk, ushort scan, uint flags) {
    INPUT input = new INPUT();
    input.type = INPUT_KEYBOARD;
    input.U.ki.wVk = vk;
    input.U.ki.wScan = scan;
    input.U.ki.dwFlags = flags;
    return input;
  }

  public static void MoveTo(int x, int y) {
    SetCursorPos(x, y);
  }

  public static void Button(string button, bool down) {
    uint flag = MOUSEEVENTF_LEFTDOWN;
    if (button == "right") flag = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
    else if (button == "middle") flag = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
    else flag = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
    INPUT[] inputs = new INPUT[] { Mouse(flag, 0) };
    SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Wheel(int dx, int dy) {
    if (dy != 0) {
      INPUT[] inputs = new INPUT[] { Mouse(MOUSEEVENTF_WHEEL, unchecked((uint)(dy * 120))) };
      SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    }
    if (dx != 0) {
      INPUT[] inputs = new INPUT[] { Mouse(MOUSEEVENTF_HWHEEL, unchecked((uint)(dx * 120))) };
      SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    }
  }

  public static ushort MapKey(string key) {
    switch (key) {
      case "Enter": return 0x0D;
      case "Backspace": return 0x08;
      case "Tab": return 0x09;
      case "Escape": return 0x1B;
      case "Delete": return 0x2E;
      case "Home": return 0x24;
      case "End": return 0x23;
      case "PageUp": return 0x21;
      case "PageDown": return 0x22;
      case "ArrowLeft": return 0x25;
      case "ArrowUp": return 0x26;
      case "ArrowRight": return 0x27;
      case "ArrowDown": return 0x28;
      case "Shift": return 0x10;
      case "Control": return 0x11;
      case "Alt": return 0x12;
      case "Meta": return 0x5B;
      case "Space": return 0x20;
      case "Insert": return 0x2D;
      case "CapsLock": return 0x14;
      case "F1": return 0x70;
      case "F2": return 0x71;
      case "F3": return 0x72;
      case "F4": return 0x73;
      case "F5": return 0x74;
      case "F6": return 0x75;
      case "F7": return 0x76;
      case "F8": return 0x77;
      case "F9": return 0x78;
      case "F10": return 0x79;
      case "F11": return 0x7A;
      case "F12": return 0x7B;
    }
    if (!string.IsNullOrEmpty(key) && key.Length == 1) {
      short mapped = VkKeyScan(key[0]);
      if (mapped != -1) return (ushort)(mapped & 0xff);
    }
    return 0;
  }

  public static void KeyEvent(string key, bool down, bool ctrl, bool alt, bool shift, bool meta) {
    List<INPUT> list = new List<INPUT>();
    if (down) {
      if (ctrl) list.Add(Key(0x11, 0, 0));
      if (alt) list.Add(Key(0x12, 0, 0));
      if (shift) list.Add(Key(0x10, 0, 0));
      if (meta) list.Add(Key(0x5B, 0, 0));
    }
    ushort vk = MapKey(key);
    if (vk != 0) {
      list.Add(Key(vk, 0, down ? 0u : KEYEVENTF_KEYUP));
    }
    if (!down) {
      if (meta) list.Add(Key(0x5B, 0, KEYEVENTF_KEYUP));
      if (shift) list.Add(Key(0x10, 0, KEYEVENTF_KEYUP));
      if (alt) list.Add(Key(0x12, 0, KEYEVENTF_KEYUP));
      if (ctrl) list.Add(Key(0x11, 0, KEYEVENTF_KEYUP));
    }
    if (list.Count > 0) {
      INPUT[] inputs = list.ToArray();
      SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    }
  }

  public static void TypeText(string text) {
    foreach (char ch in text) {
      if (ch == '\n' || ch == '\r') {
        KeyEvent("Enter", true, false, false, false, false);
        KeyEvent("Enter", false, false, false, false, false);
        continue;
      }
      if (ch == '\t') {
        KeyEvent("Tab", true, false, false, false, false);
        KeyEvent("Tab", false, false, false, false, false);
        continue;
      }
      INPUT down = Key(0, ch, KEYEVENTF_UNICODE);
      INPUT up = Key(0, ch, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
      INPUT[] inputs = new INPUT[] { down, up };
      SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
    }
  }

  public static void ReleaseAll() {
    Button("left", false);
    Button("right", false);
    Button("middle", false);
    KeyEvent("Shift", false, false, false, false, false);
    KeyEvent("Control", false, false, false, false, false);
    KeyEvent("Alt", false, false, false, false, false);
    KeyEvent("Meta", false, false, false, false, false);
  }
}
"@

[FineDeskNative]::SetProcessDPIAware() | Out-Null

function Write-Reply($object) {
  $json = ($object | ConvertTo-Json -Compress -Depth 6)
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Pixel([double]$unit, [int]$size) {
  $max = [Math]::Max(0, $size - 1)
  return [int][Math]::Round($unit * $max)
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $id = 0
  try {
    $msg = $line | ConvertFrom-Json
    $id = [int]$msg.id
    if ($msg.op -eq "quit") {
      [FineDeskNative]::ReleaseAll()
      Write-Reply @{ id = $id; ok = $true }
      break
    }
    $probe = [FineDeskNative]::Probe()
    if ($msg.op -eq "probe") {
      Write-Reply @{
        id = $id
        ok = $true
        allowed = [bool]$probe["allowed"]
        reason = [string]$probe["reason"]
        credentialField = [bool]$probe["credentialField"]
        width = [int]$probe["width"]
        height = [int]$probe["height"]
        desktop = [string]$probe["desktop"]
      }
      continue
    }
    if ($msg.op -ne "inject") {
      Write-Reply @{ id = $id; ok = $false; reason = "unknown_op" }
      continue
    }
    $event = $msg.event
    $kind = [string]$event.kind
    if ($kind -eq "release") {
      [FineDeskNative]::ReleaseAll()
      Write-Reply @{ id = $id; ok = $true; reason = "released" }
      continue
    }
    if (-not [bool]$probe["allowed"]) {
      Write-Reply @{ id = $id; ok = $false; reason = [string]$probe["reason"] }
      continue
    }
    if (($kind -eq "key" -or $kind -eq "text") -and [bool]$probe["credentialField"]) {
      Write-Reply @{ id = $id; ok = $false; reason = "credential_field" }
      continue
    }
    $width = [int]$probe["width"]
    $height = [int]$probe["height"]
    if ($kind -eq "pointer") {
      $x = Pixel ([double]$event.x) $width
      $y = Pixel ([double]$event.y) $height
      [FineDeskNative]::MoveTo($x, $y)
      if ([string]$event.action -eq "down") {
        [FineDeskNative]::Button([string]$event.button, $true)
      } elseif ([string]$event.action -eq "up") {
        [FineDeskNative]::Button([string]$event.button, $false)
      }
      Write-Reply @{ id = $id; ok = $true }
      continue
    }
    if ($kind -eq "wheel") {
      $x = Pixel ([double]$event.x) $width
      $y = Pixel ([double]$event.y) $height
      [FineDeskNative]::MoveTo($x, $y)
      $dx = 0
      $dy = 0
      if ($event.dx) { $dx = [int][Math]::Round([double]$event.dx) }
      if ($event.dy) { $dy = [int][Math]::Round([double]$event.dy) }
      # Phone dy > 0 means scroll down; Windows wheel is opposite sign.
      [FineDeskNative]::Wheel(-$dx, -$dy)
      Write-Reply @{ id = $id; ok = $true }
      continue
    }
    if ($kind -eq "key") {
      [FineDeskNative]::KeyEvent(
        [string]$event.key,
        ([string]$event.action -eq "down"),
        [bool]$event.ctrl,
        [bool]$event.alt,
        [bool]$event.shift,
        [bool]$event.meta
      )
      Write-Reply @{ id = $id; ok = $true }
      continue
    }
    if ($kind -eq "text") {
      [FineDeskNative]::TypeText([string]$event.text)
      Write-Reply @{ id = $id; ok = $true }
      continue
    }
    Write-Reply @{ id = $id; ok = $false; reason = "unknown_kind" }
  } catch {
    Write-Reply @{ id = $id; ok = $false; reason = "helper_error" }
  }
}
