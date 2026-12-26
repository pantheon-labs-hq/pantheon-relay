-- Which staff may read a section of the handbook: 1 every staff member, 2 Moderators and up, 3 Admins (the rungs in src/roles.ts).
ALTER TABLE staff_docs ADD COLUMN level INTEGER NOT NULL DEFAULT 1 CHECK (level IN (1, 2, 3));
