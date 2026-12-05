import { existsSync } from 'node:fs';
import path from 'node:path';

export interface BrowserBinary {
  name: string;
  executablePath: string;
}

export function findInstalledBrowser(): BrowserBinary | null {
  const localAppData = process.env.LOCALAPPDATA ?? '';
  const programFiles = process.env.PROGRAMFILES ?? 'C:\\Program Files';
  const programFilesX86 = process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)';

  const candidates: BrowserBinary[] = [
    {
      name: 'Google Chrome',
      executablePath: path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    },
    {
      name: 'Google Chrome (x86)',
      executablePath: path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    },
    ...(localAppData
      ? [
          {
            name: 'Google Chrome (User)',
            executablePath: path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          },
        ]
      : []),
    {
      name: 'Microsoft Edge',
      executablePath: path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    },
    {
      name: 'Microsoft Edge (x64)',
      executablePath: path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    },
  ];

  for (const item of candidates) {
    if (existsSync(item.executablePath)) {
      return item;
    }
  }
  return null;
}
