export type DeploymentMode =
  | 'github-codespaces-zero-storage'
  | 'github-actions-zero-storage';

export type VpnProtocol = 'vless-ws-tls' | 'tailscale-ephemeral';

export interface CryptoBundle {
  vlessUuid: string;
  wsPath: string;
  generatedAt: string;
}

export interface RuntimeTunnelStatus {
  active: boolean;
  host: string;
  uuid: string;
  wsPath: string;
  egressIp: string;
  vlessUri: string;
  startedAt: string;
}

export interface VpnConfigState {
  githubUsername: string;
  repoName: string;
  deploymentMode: DeploymentMode;
  protocol: VpnProtocol;
  customTunnelHost: string;
  localPort: number;
  clientName: string;
  actionsDurationMinutes: number;
  keys: CryptoBundle;
}

export interface GeneratedRepoFile {
  path: string;
  label: string;
  language: 'yaml' | 'bash' | 'json' | 'markdown';
  description: string;
  content: string;
}

export interface ClientConnectionArtifact {
  title: string;
  uriOrConfig: string;
  filename: string;
  qrPayload: string;
  notes: string;
}
