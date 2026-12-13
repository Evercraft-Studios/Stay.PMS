import { AlertTriangle } from 'lucide-react';
import type { SystemStatus } from '../shared/types.ts';

interface EncryptionNoticeBannerProps {
  systemStatus: SystemStatus | null;
}

export function EncryptionNoticeBanner({ systemStatus }: EncryptionNoticeBannerProps) {
  if (!systemStatus || systemStatus.encryptionKeyConfigured || !systemStatus.encryptionWarning) {
    return null;
  }

  return (
    <div
      role="status"
      className="border-b border-amber-300/80 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 sm:px-6"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <p className="leading-relaxed">{systemStatus.encryptionWarning}</p>
      </div>
    </div>
  );
}
