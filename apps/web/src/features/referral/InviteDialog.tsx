import type { ReferralDto } from '@casecapture/shared';
import { Dialog } from '@/ui/overlays';
import { InviteDetails, useInviteCopy } from './InviteDetails';

/** "Invite a colleague" pop-up (a bottom sheet on phones): the reward in plain words, the link and the buttons that share it. */
export function InviteDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (open: boolean) => void; data: ReferralDto }) {
  const copy = useInviteCopy(data);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title={copy.headline} description={copy.body}>
      <InviteDetails data={data} copy={copy} />
    </Dialog>
  );
}
