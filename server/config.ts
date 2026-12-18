import path from 'node:path';
import fs from 'node:fs';

export type AppConfig = {
  port: number;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  backupsDir: string;
  tmpDir: string;
  demoMode: boolean;
  cookieSecure: boolean;
  nodeEnv: string;
  maxUploadBytes: number;
};

export function getConfig(): AppConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
  const nodeEnv = process.env.NODE_ENV || 'development';
  return {
    port: Number(process.env.PORT || 3001),
    dataDir,
    dbPath: path.join(dataDir, 'collectif.sqlite'),
    uploadsDir: path.join(dataDir, 'uploads'),
    backupsDir: path.join(dataDir, 'backups'),
    tmpDir: path.join(dataDir, 'tmp'),
    demoMode: process.env.DEMO_MODE === '1',
    cookieSecure: process.env.COOKIE_SECURE !== undefined ? process.env.COOKIE_SECURE === '1' : nodeEnv === 'production',
    nodeEnv,
    maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 25) * 1024 * 1024,
  };
}

export function ensureDataDirs(): AppConfig {
  const config = getConfig();
  for (const dir of [config.dataDir, config.uploadsDir, config.backupsDir, config.tmpDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return config;
}
