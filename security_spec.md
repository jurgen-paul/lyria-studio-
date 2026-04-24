# Security Spec for Lyria Studio

## 1. Data Invariants
- A `SavedSong` must belong to the user who created it (`userId` check).
- Users can only read, create, and delete their own songs.
- User profiles (`users/{userId}`) are private to that user.
- All IDs must be strictly alphanumeric (128 chars max).
- Timestamps must be validated against `request.time`.

## 2. The Dirty Dozen (Attack Vectors)
1. **Identity Theft**: Attempt to create a song with another user's `userId`.
2. **Profile Scraping**: Attempt to read all documents in the `users` collection.
3. **Song Hijacking**: Attempt to update the `audioUrl` of someone else's song.
4. **Timestamp Spoofing**: Attempt to set a future `timestamp` on a song.
5. **ID Poisoning**: Attempt to create a song with a 1MB string as the ID.
6. **Shadow Update**: Attempt to add an `isAdmin: true` field to a user profile.
7. **PII Leak**: Attempt to read the email of another user.
8. **Resource Exhaustion**: Send a 1MB string in the `title` field.
9. **Relational Break**: Create a song without a valid user profile existing (if enforced).
10. **Query Scraping**: Attempt to list songs without a `where('userId', '==', auth.uid)` filter.
11. **Terminal State Break**: Attempt to modify a song after it's been "locked" (if applicable).
12. **Immortality Break**: Attempt to change the `createdAt` date of a user profile.

## 3. Test Runner (Conceptual)
All tests should return `PERMISSION_DENIED` for unauthorized or malformed requests.
