// /p/<id>: a patient page. A chat app's fetch gets the page with a card made from the page's readable preview record (see ../../lib/chatPreview.js); a person's browser gets the static page as before.
import { routes, servePreview } from '../../lib/chatPreview.js';

export const onRequest = (context) => servePreview(context, { kind: 'patient', path: routes.patient(String(context.params.id)) });
