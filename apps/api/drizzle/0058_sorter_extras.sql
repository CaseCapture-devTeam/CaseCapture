-- SHARED PHOTO SORTER, the trained brain: an example may carry the photo's extra numbers (colour measurements, the face check's numbers, the frame's shape, camera, gray), as a JSON array of
-- numbers. Never the picture, a name or a place. Nullable: the examples sent before keep teaching the prototypes only.
ALTER TABLE `sorter_examples` ADD `extra` text;
