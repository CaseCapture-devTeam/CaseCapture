import { TEAM_BOXES_PER_CALL_MAX, type TeamBoxIn, type TeamNeedsBox } from '@casecapture/shared';
import type { TeamApi } from './api';
import { boxFor, currentDeviceId } from './device';

/**
 * Handing the case key to a colleague's (or one's own) other device, without a link: a device that HOLDS the case key reads `needsBoxes` in the open answer
 * (the devices that wait for a box and that this caller may fill), locks the key for each with that device's public key and stores the boxes in one call.
 *
 * Rules that keep it safe and quiet:
 *  - only a key holder calls this (the lead's pass, a member's `load` with a key), and only for boxes it can make;
 *  - a box is made for a person other than the viewer ONLY when the viewer is the lead of that case (the server refuses it from anybody else anyway);
 *  - never for the device that is asking, never more than {@link TEAM_BOXES_PER_CALL_MAX} in one call;
 *  - ONE attempt: a failure is left for the next natural look at the case (the server lists the same devices again), there is no retry loop here.
 * Nothing but boxes (ciphertext only the target device can open) leaves the device. Never throws.
 */
export async function fillBoxes(
  api: Pick<TeamApi, 'putBoxes'>,
  teamCaseId: string,
  keyText: string,
  needs: readonly TeamNeedsBox[] | undefined,
  viewer: { userId: string; isLead: boolean },
): Promise<number> {
  if (!needs?.length) return 0;
  const me = currentDeviceId();
  const seen = new Set<string>();
  const boxes: TeamBoxIn[] = [];
  for (const n of needs) {
    if (boxes.length >= TEAM_BOXES_PER_CALL_MAX) break;
    if (!viewer.isLead && n.userId !== viewer.userId) continue;
    if (n.deviceId === me) continue;
    const id = `${n.userId}|${n.deviceId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    try {
      boxes.push({ userId: n.userId, deviceId: n.deviceId, box: await boxFor(n.publicKey, keyText) });
    } catch {
      /* a lock that is not valid is left out: that device simply stays "waiting" */
    }
  }
  if (!boxes.length) return 0;
  try {
    return await api.putBoxes(teamCaseId, boxes);
  } catch {
    return 0;
  }
}
