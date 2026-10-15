// DEVELOPER TOOL (not part of the app): mounts the case video studio on the drawn sample case of a specialty, with the real code, so a sample video and a picture of the
// studio can be made without signing in. Address: /studio-sample.html?specialty=cosmetic&lang=en
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import i18n from './i18n';
import { db, openUserDb } from './storage/db';
import { getSpecialty, useEditor } from './app/stores';
import StudioDialog from './features/caseVideo/studio/StudioDialog';
import { ConfirmHost, ToastHost } from './ui/overlays';

const q = new URLSearchParams(location.search);
const specialty = q.get('specialty') ?? 'cosmetic';
const lang = q.get('lang') === 'ar' ? 'ar' : 'en';

async function main() {
  await openUserDb('sample-maker');
  await i18n.changeLanguage(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  const { openSample } = await import('./features/sample/install');
  const id = await openSample(specialty, lang);
  const load = async () => {
    const c = (await db.cases.get(id))!;
    const photos = await db.photos.where('caseId').equals(id).toArray();
    useEditor.setState({ c, photos, loading: false, missing: false, refreshPhotos: load } as never);
    return { c, photos };
  };
  const { c, photos } = await load();
  createRoot(document.getElementById('root')!).render(
    <>
      <StudioDialog open onOpenChange={() => undefined} c={c} sp={getSpecialty(specialty)} photos={photos} />
      <ConfirmHost />
      <ToastHost />
    </>,
  );
  (window as unknown as { __studio: boolean }).__studio = true;
}
void main();
