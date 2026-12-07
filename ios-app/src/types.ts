import { PowerMode } from './theme';

export type ConnectionMode = 'auto' | 'lan' | 'internet';
export type TransportType = 'lan' | 'internet';

export interface PCProfile {
  id?: string;
  ip: string;
  port: number;
  token: string;
  name?: string;
  remoteUrl?: string;
  mode?: ConnectionMode;
  lastConnectedAt?: number;
}

export interface CpuTelemetry {
  name: string;
  usage_percent: number;
  temperature_c: number | null;
  temp_source: string;
  freq_mhz: number | null;
  cores_physical: number | null;
  cores_logical: number | null;
}

export interface GpuTelemetry {
  available: boolean;
  name: string;
  usage_percent: number;
  temperature_c: number | null;
  vram_used_gb: number;
  vram_total_gb: number;
  vram_percent: number;
  power_w: number | null;
  power_limit_w: number | null;
  clock_mhz: number | null;
  source: string;
}

export interface RamTelemetry {
  used_gb: number;
  total_gb: number;
  available_gb: number;
  percent: number;
}

export interface BatteryTelemetry {
  present: boolean;
  percent: number;
  plugged_in: boolean;
  charging: boolean;
  power_source: 'ac_300w' | 'usb_c' | 'battery' | string;
  power_source_label: string;
  time_left_min: number | null;
  charge_rate_w: number | null;
}

export interface DisplayTelemetry {
  refresh_rate_hz: number | null;
  width: number | null;
  height: number | null;
}

export interface PowerTelemetry {
  windows_plan: string;
  power_mode: PowerMode | string;
  power_mode_source: 'llt' | 'windows' | string;
  llt_available: boolean;
  conservation_mode: boolean | null;
  conservation_supported: boolean;
}

export interface AudioTelemetry {
  volume: number | null;
  muted: boolean | null;
}

export interface SystemTelemetry {
  shutdown_remaining_sec: number | null;
  remote_url?: string | null;
}

export interface TelemetrySnapshot {
  cpu: CpuTelemetry;
  gpu: GpuTelemetry;
  ram: RamTelemetry;
  battery: BatteryTelemetry;
  display: DisplayTelemetry;
  power: PowerTelemetry;
  audio: AudioTelemetry;
  system: SystemTelemetry;
}

export interface MacroItem {
  id: string;
  label: string;
  subtitle: string;
  icon: string;
  image?: string;
  color: string;
  type: 'hotkey' | 'app' | 'screenshot' | 'url' | string;
  keys?: string[];
  path?: string;
  app_key?: string;
  url?: string;
  mode?: string;
}

export interface InstalledApp {
  name: string;
  path: string;
  args?: string[];
  image?: string | null;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface ToastMessage {
  id: number;
  text: string;
  ok: boolean;
}
