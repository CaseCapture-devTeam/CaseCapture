// /s/<id>: a shared case link. A chat app's fetch gets the page with a card made from the link's readable preview record (see ../../lib/chatPreview.js); a person's browser gets the static page as before.
import { routes, servePreview } from '../../lib/chatPreview.js';

export const onRequest = (context) => servePreview(context, { kind: 'share', path: routes.share(String(context.params.id)) });
