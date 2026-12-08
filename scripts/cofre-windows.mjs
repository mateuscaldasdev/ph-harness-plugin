// Proteção do Windows (DPAPI, usuário atual) para o cofre, pelo PowerShell que já vem no sistema.
// O valor em texto só existe dentro da janelinha e, na hora de usar, dentro deste processo.
import { spawn } from 'node:child_process';

const UTF8 = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::InputEncoding=[Text.Encoding]::UTF8;';

const JANELA = `${UTF8}
Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing
$f = New-Object Windows.Forms.Form
$f.Text = 'PH Harness · cofre'; $f.Width = 480; $f.Height = 230; $f.StartPosition = 'CenterScreen'; $f.TopMost = $true
$f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false
$l = New-Object Windows.Forms.Label
$l.Text = "Cole aqui o valor de $env:COFRE_NOME" + $(if ($env:COFRE_DESCRICAO) { " ($env:COFRE_DESCRICAO)" } else { '' }) + ".\`nFica cifrado neste PC, só no seu usuário. O Claude usa pelo nome e não vê o valor."
$l.Left = 16; $l.Top = 14; $l.Width = 440; $l.Height = 56
$t = New-Object Windows.Forms.TextBox
$t.UseSystemPasswordChar = $true; $t.Left = 16; $t.Top = 78; $t.Width = 432
$ok = New-Object Windows.Forms.Button; $ok.Text = 'Guardar'; $ok.Left = 268; $ok.Top = 124; $ok.Width = 88; $ok.DialogResult = 'OK'
$c = New-Object Windows.Forms.Button; $c.Text = 'Cancelar'; $c.Left = 362; $c.Top = 124; $c.Width = 88; $c.DialogResult = 'Cancel'
$f.Controls.AddRange(@($l, $t, $ok, $c)); $f.AcceptButton = $ok; $f.CancelButton = $c
$f.Add_Shown({ $f.Activate(); $t.Focus() })
if ($f.ShowDialog() -eq 'OK' -and $t.Text.Trim().Length -gt 0) {
  [Console]::Out.Write((ConvertFrom-SecureString (ConvertTo-SecureString $t.Text.Trim() -AsPlainText -Force)))
}`;

const PROTEGER = `${UTF8}
$v = [Console]::In.ReadToEnd()
[Console]::Out.Write((ConvertFrom-SecureString (ConvertTo-SecureString $v -AsPlainText -Force)))`;

const ABRIR = `${UTF8}
$ErrorActionPreference = 'Stop'
$b = [Console]::In.ReadToEnd() | ConvertFrom-Json
$r = @{}
foreach ($p in $b.PSObject.Properties) {
  $s = ConvertTo-SecureString $p.Value
  $r[$p.Name] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
}
[Console]::Out.Write(($r | ConvertTo-Json -Compress))`;

const powershell = (script, { entrada = '', ambiente = {} } = {}) =>
  new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('o cofre usa a proteção do Windows; neste sistema ainda não está disponível'));
    // script inteiro de uma vez (-EncodedCommand): lido pela entrada, o PowerShell quebraria os blocos de várias linhas
    const b64 = Buffer.from(entrada, 'utf8').toString('base64');
    const completo = entrada ? script.replace('[Console]::In.ReadToEnd()', `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))`) : script;
    const codificado = Buffer.from(completo, 'utf16le').toString('base64');
    const p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', codificado], { env: { ...process.env, ...ambiente }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (codigo) => (codigo === 0 ? resolve(out.trim()) : reject(new Error(`proteção do Windows falhou (${err.trim().split('\n')[0]})`))));
  });

export const windows = {
  pedir: async (nome, descricao) => (await powershell(JANELA, { ambiente: { COFRE_NOME: nome, COFRE_DESCRICAO: descricao } })) || null,
  proteger: (valor) => powershell(PROTEGER, { entrada: valor }),
  abrir: async (blobs) => {
    const saida = await powershell(ABRIR, { entrada: JSON.stringify(blobs) });
    // erro de leitura sem trecho da saída (ela teria os valores)
    try {
      return saida ? JSON.parse(saida) : {};
    } catch {
      throw new Error('proteção do Windows devolveu uma resposta ilegível');
    }
  },
};
