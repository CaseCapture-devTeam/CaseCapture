import { useEffect, useId } from 'react';
import type { ReferralDto } from '@casecapture/shared';
import { InviteDialog } from './InviteDialog';
import { registerInviteHost, useInviteDialog, useInviteHosts } from './inviteDialogStore';

/**
 * Draws the shared "Invite a colleague" pop-up, unless another host on the page already does (the first one to mount wins, so the
 * pop-up is never doubled). Whatever offers an invite renders one next to its button, so the button always has a pop-up to open.
 */
export function InviteDialogHost({ data }: { data: ReferralDto }) {
  const id = useId();
  useEffect(() => registerInviteHost(id), [id]);
  const active = useInviteHosts((s) => s.ids[0] === id);
  const open = useInviteDialog((s) => s.open);
  const setOpen = useInviteDialog((s) => s.set);
  if (!active) return null;
  return <InviteDialog open={open} onOpenChange={setOpen} data={data} />;
}
