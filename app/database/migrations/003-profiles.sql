CREATE TABLE profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9_]{2,23}$'),
  bio TEXT NOT NULL DEFAULT '' CHECK (char_length(bio) <= 280),
  photo BYTEA,
  photo_type TEXT,
  photo_version UUID,
  CHECK (
    (photo IS NULL AND photo_type IS NULL AND photo_version IS NULL)
    OR (photo IS NOT NULL AND photo_type IS NOT NULL AND photo_version IS NOT NULL
      AND octet_length(photo) BETWEEN 1 AND 3145728
      AND photo_type IN ('image/jpeg', 'image/png', 'image/webp'))
  )
);
