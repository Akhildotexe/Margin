[Setup]
AppId={{C3AB2EA3-E0C9-4B97-8A69-99915061042E}
AppName=Margin
AppVersion={#Version}
AppPublisher=Margin
AppPublisherURL=https://github.com/Akhildotexe/Margin
AppUpdatesURL=https://github.com/Akhildotexe/Margin/releases
DefaultDirName={localappdata}\Programs\Margin
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
UninstallDisplayIcon={app}\Margin.exe
SetupIconFile={#AppTree}\resources\app\resources\win32\code.ico
WizardStyle=modern
OutputDir={#Output}
OutputBaseFilename=Margin-{#Version}-Windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
DisableProgramGroupPage=yes
ChangesAssociations=yes
CloseApplications=yes
RestartApplications=no
VersionInfoVersion={#Version}.0

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked
Name: openfolder; Description: "Add Open with Margin to folder menus"; Flags: unchecked

[Files]
Source: "{#AppTree}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Margin"; Filename: "{app}\Margin.exe"; AppUserModelID: "Margin.Workbench"
Name: "{autodesktop}\Margin"; Filename: "{app}\Margin.exe"; Tasks: desktopicon; AppUserModelID: "Margin.Workbench"

[Registry]
Root: HKCU; Subkey: "Software\Classes\margin"; ValueType: string; ValueName: ""; ValueData: "URL:Margin"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\margin"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\margin\shell\open\command"; ValueType: string; ValueData: """{app}\Margin.exe"" --open-url -- ""%1"""
Root: HKCU; Subkey: "Software\Classes\Directory\shell\Margin"; ValueType: string; ValueData: "Open with Margin"; Flags: uninsdeletekey; Tasks: openfolder
Root: HKCU; Subkey: "Software\Classes\Directory\shell\Margin"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\Margin.exe"; Tasks: openfolder
Root: HKCU; Subkey: "Software\Classes\Directory\shell\Margin\command"; ValueType: string; ValueData: """{app}\Margin.exe"" -- ""%1"""; Tasks: openfolder

[Run]
Filename: "{app}\Margin.exe"; Description: "Open Margin"; Flags: postinstall nowait skipifsilent
