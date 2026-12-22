# Fixes

## Bug 1: Missing comma in ServiceRequest schema
- File: src/models/ServiceRequest.js
- Why it happened: A comma was missing at the end of the `priority` field definition before `status`, causing a syntax error that stopped the server, linter, and tests from running.
- Fix: Added the missing comma after the `priority` field in `serviceRequestSchema`.

## Bug 2: Assignment instead of comparison in requireAdmin
- File: src/middleware/auth.js
- Why it happened: `requireAdmin` used `=` instead of `===` in `if (req.user.role = 'admin')`, which reassigned the user's role to `'admin'` and allowed any logged-in student to access admin-only routes.
- Fix: Changed the condition to `if (req.user.role === 'admin')` so only administrators pass the check.

## Bug 3: Password hash returned in auth responses
- File: src/models/User.js
- Why it happened: The `User` schema did not remove the `password` field during JSON serialization, so `/api/auth/register`, `/api/auth/login`, and `/api/auth/me` exposed the hashed password in the response body.
- Fix: Added a `toJSON` transform on `userSchema` that deletes `password` before returning user objects.

## Bug 4: Missing ownership check on GET /api/requests/:id
- File: src/routes/requests.js
- Why it happened: The `GET /api/requests/:id` route returned any request by ID without calling `isOwnerOrAdmin`, allowing students to view other students' requests.
- Fix: Added an `isOwnerOrAdmin(req.user, request)` check and returned `403` when a student requests someone else's record.

## Bug 5: Unresolved stats counted Closed requests
- File: src/routes/requests.js
- Why it happened: The aggregation in `GET /api/requests/stats/unresolved-by-category` only filtered out `Resolved` (`status: { $ne: 'Resolved' }`), so finished `Closed` requests were still counted as open.
- Fix: Updated the `$match` stage to `status: { $nin: ['Resolved', 'Closed'] }` so only open statuses (`Submitted`, `Assigned`, `In Progress`) are counted.

## Bug 6: Status transitions allowed skipping steps
- File: src/utils/workflow.js
- Why it happened: `canTransition` checked `next > current`, which let a request jump over intermediate stages (for example, directly from `Submitted` to `Closed`).
- Fix: Changed the check to `next === current + 1` so a request can only move forward one step at a time.

## Bug 7: Error handler leaked stack traces and returned 500 for invalid IDs
- File: src/middleware/errorHandler.js
- Why it happened: The error middleware always sent `stack: err.stack` in JSON responses and treated Mongoose `CastError` (invalid ObjectId) as a `500` server error instead of a `400` bad request.
- Fix: Removed `stack` from error responses, hid internal `500` error details behind a generic message, and mapped `CastError` and `ValidationError` to `400` (and duplicate key errors to `409`).

## Warning 1: Duplicate email index on User schema
- File: src/models/User.js
- Why it happened: `email` had `unique: true` inside the schema field definition and was also indexed again with `userSchema.index({ email: 1 }, { unique: true })`, causing Mongoose to log a duplicate schema index warning.
- Fix: Removed the redundant `userSchema.index({ email: 1 }, { unique: true })` call and kept `unique: true` on the `email` field.
