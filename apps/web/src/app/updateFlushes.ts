import { onBeforeUpdate } from './beforeUpdate';

/**
 * Everything that keeps something only in memory, and is told to put it away just before the app reloads itself for an update (see beforeUpdate.ts).
 * Each one is loaded on demand, so this list adds nothing to the first download. Anything that is already written to the device's database
 * as it happens (the backup queue of Google Drive, the payment requests waiting to be sent, the settings waiting for the other devices) comes back by itself after the reload.
 *
 *  - the open case: a change typed a moment ago is saved to the device (the editor saves after 600 ms; this is the "save now");
 *  - the usage events and other things waiting to be sent to our server (the sync outbox);
 *  - the colleagues' comments and ticks waiting in the team outbox;
 *  - a patient page or shared link whose update was only waiting for its minute.
 */
export function registerUpdateFlushes(): () => void {
  const stops = [
    onBeforeUpdate('editor', async () => {
      const { useEditor } = await import('./stores');
      await useEditor.getState().flush();
    }),
    onBeforeUpdate('syncOutbox', async () => {
      const { flushOutbox } = await import('@/features/sync/engine');
      await flushOutbox();
    }),
    onBeforeUpdate('teamOutbox', async () => {
      const [{ flushOutbox }, { teamApi }] = await Promise.all([import('@/features/team/outbox'), import('@/features/team/api')]);
      await flushOutbox(teamApi);
    }),
    onBeforeUpdate('pageUpdates', async () => {
      const { flushScheduled } = await import('@/features/pages/autoUpdate');
      await flushScheduled();
    }),
  ];
  return () => stops.forEach((stop) => stop());
}
