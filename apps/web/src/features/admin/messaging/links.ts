/** Where "Message these dentists" goes: the new-campaign form with the segment already chosen (a built-in group's Insights id, or a segment id). */
export const messagingNewLink = (segment?: string | null): string => `/admin/messaging?campaign=new${segment ? `&segment=${encodeURIComponent(segment)}` : ''}`;

/** Open an existing campaign in the form. */
export const messagingEditLink = (id: string): string => `/admin/messaging?campaign=${encodeURIComponent(id)}`;
