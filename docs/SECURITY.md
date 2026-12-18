# Security rules
- No secrets or real customer data (cards, contacts, exports) in Git.
- The secret key stays on the server; normal requests use the user's token so RLS applies.
- Every new table enables RLS and gets an isolation test.
- Changes reach main through a pull request with passing CI.
- Separate keys and databases for development, staging and production.
- A leaked secret is rotated immediately; deleting the commit is not enough.
