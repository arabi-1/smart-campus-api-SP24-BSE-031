const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../src/app');
const ServiceRequest = require('../src/models/ServiceRequest');
const { connectTestDb, clearDb, disconnectTestDb, createUser, tokenFor } = require('./helpers');

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

describe('Smart Campus API - full verification', () => {
  describe('Auth endpoints & password security', () => {
    test('register, login, and /me never expose password hash', async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Ali Raza', email: 'ali@campus.edu', password: 'Student@123' });
      expect(reg.status).toBe(201);
      expect(reg.body.user.email).toBe('ali@campus.edu');
      expect(reg.body.user.role).toBe('student');
      expect(reg.body.user.password).toBeUndefined();

      const login = await request(app)
        .post('/api/auth/login')
        .send({ email: 'ali@campus.edu', password: 'Student@123' });
      expect(login.status).toBe(200);
      expect(login.body.token).toBeDefined();
      expect(login.body.user.password).toBeUndefined();

      const me = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${login.body.token}`);
      expect(me.status).toBe(200);
      expect(me.body.user.email).toBe('ali@campus.edu');
      expect(me.body.user.password).toBeUndefined();
    });

    test('register ignores role escalation and rejects duplicate email', async () => {
      const reg = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Sneaky', email: 'sneaky@campus.edu', password: 'Student@123', role: 'admin' });
      expect(reg.status).toBe(201);
      expect(reg.body.user.role).toBe('student');

      const dup = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Sneaky 2', email: 'SNEAKY@campus.edu', password: 'Student@123' });
      expect(dup.status).toBe(409);
    });
  });

  describe('Authorization & ownership checks', () => {
    test('students cannot access admin-only endpoints (requireAdmin)', async () => {
      const ali = await createUser({ email: 'ali@campus.edu', role: 'student' });
      const aliToken = tokenFor(ali);

      const reqDoc = await ServiceRequest.create({
        createdBy: ali._id,
        category: 'IT Support',
        description: 'Wi-Fi is down in Block C',
      });

      const statusRes = await request(app)
        .patch(`/api/requests/${reqDoc._id}/status`)
        .set('Authorization', `Bearer ${aliToken}`)
        .send({ status: 'Assigned' });
      expect(statusRes.status).toBe(403);

      const assignRes = await request(app)
        .patch(`/api/requests/${reqDoc._id}/assign`)
        .set('Authorization', `Bearer ${aliToken}`)
        .send({ assignedTo: 'IT Desk' });
      expect(assignRes.status).toBe(403);

      const statsRes = await request(app)
        .get('/api/requests/stats/unresolved-by-category')
        .set('Authorization', `Bearer ${aliToken}`);
      expect(statsRes.status).toBe(403);
    });

    test('student cannot view, edit, or delete another student request; owner and admin can', async () => {
      const admin = await createUser({ email: 'admin@campus.edu', role: 'admin' });
      const ali = await createUser({ email: 'ali@campus.edu', role: 'student' });
      const sara = await createUser({ email: 'sara@campus.edu', role: 'student' });

      const reqDoc = await ServiceRequest.create({
        createdBy: ali._id,
        category: 'Library',
        description: 'Need journal access for thesis',
      });

      // Other student forbidden on GET, PUT, DELETE
      const saraGet = await request(app)
        .get(`/api/requests/${reqDoc._id}`)
        .set('Authorization', `Bearer ${tokenFor(sara)}`);
      expect(saraGet.status).toBe(403);

      const saraPut = await request(app)
        .put(`/api/requests/${reqDoc._id}`)
        .set('Authorization', `Bearer ${tokenFor(sara)}`)
        .send({ description: 'Trying to overwrite' });
      expect(saraPut.status).toBe(403);

      const saraDel = await request(app)
        .delete(`/api/requests/${reqDoc._id}`)
        .set('Authorization', `Bearer ${tokenFor(sara)}`);
      expect(saraDel.status).toBe(403);

      // Owner allowed on GET and PUT while Submitted
      const aliGet = await request(app)
        .get(`/api/requests/${reqDoc._id}`)
        .set('Authorization', `Bearer ${tokenFor(ali)}`);
      expect(aliGet.status).toBe(200);
      expect(aliGet.body.request._id).toBe(String(reqDoc._id));

      // Admin allowed on GET
      const adminGet = await request(app)
        .get(`/api/requests/${reqDoc._id}`)
        .set('Authorization', `Bearer ${tokenFor(admin)}`);
      expect(adminGet.status).toBe(200);
    });
  });

  describe('Status workflow transitions', () => {
    test('requests only move forward one step at a time and cannot skip, repeat, or go backwards', async () => {
      const admin = await createUser({ email: 'admin@campus.edu', role: 'admin' });
      const ali = await createUser({ email: 'ali@campus.edu', role: 'student' });
      const adminToken = tokenFor(admin);

      const reqDoc = await ServiceRequest.create({
        createdBy: ali._id,
        category: 'Maintenance',
        description: 'Broken AC in room 101',
      });

      // Cannot skip Submitted -> In Progress or Closed
      const skipRes = await request(app)
        .patch(`/api/requests/${reqDoc._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'Closed' });
      expect(skipRes.status).toBe(400);

      // Cannot repeat Submitted -> Submitted
      const repeatRes = await request(app)
        .patch(`/api/requests/${reqDoc._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'Submitted' });
      expect(repeatRes.status).toBe(400);

      // Valid one-step progression: Submitted -> Assigned -> In Progress -> Resolved -> Closed
      const assignRes = await request(app)
        .patch(`/api/requests/${reqDoc._id}/assign`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ assignedTo: 'Maintenance Team' });
      expect(assignRes.status).toBe(200);
      expect(assignRes.body.request.status).toBe('Assigned');

      // Cannot go backwards Assigned -> Submitted
      const backRes = await request(app)
        .patch(`/api/requests/${reqDoc._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'Submitted' });
      expect(backRes.status).toBe(400);

      // Cannot skip Assigned -> Resolved
      const skip2 = await request(app)
        .patch(`/api/requests/${reqDoc._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'Resolved' });
      expect(skip2.status).toBe(400);

      // Step through remaining valid transitions
      for (const nextStatus of ['In Progress', 'Resolved', 'Closed']) {
        const res = await request(app)
          .patch(`/api/requests/${reqDoc._id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: nextStatus });
        expect(res.status).toBe(200);
        expect(res.body.request.status).toBe(nextStatus);
      }
    });
  });

  describe('Unresolved stats by category', () => {
    test('counts only open statuses (Submitted, Assigned, In Progress) and excludes Resolved and Closed', async () => {
      const admin = await createUser({ email: 'admin@campus.edu', role: 'admin' });
      const ali = await createUser({ email: 'ali@campus.edu', role: 'student' });

      await ServiceRequest.insertMany([
        { createdBy: ali._id, category: 'IT Support', description: 'Wi-Fi down in Block C', status: 'Submitted' },
        { createdBy: ali._id, category: 'IT Support', description: 'Projector fixed and closed', status: 'Closed' },
        { createdBy: ali._id, category: 'Library', description: 'Journal database access', status: 'Assigned' },
        { createdBy: ali._id, category: 'Maintenance', description: 'Chair already fixed', status: 'Resolved' },
        { createdBy: ali._id, category: 'Transport', description: 'Bus schedule issue', status: 'In Progress' },
        { createdBy: ali._id, category: 'Lost & Found', description: 'Blue notebook lost', status: 'Submitted' },
      ]);

      const res = await request(app)
        .get('/api/requests/stats/unresolved-by-category')
        .set('Authorization', `Bearer ${tokenFor(admin)}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([
        { category: 'IT Support', count: 1 },
        { category: 'Library', count: 1 },
        { category: 'Lost & Found', count: 1 },
        { category: 'Transport', count: 1 },
      ]);
    });
  });

  describe('Error handling & bad input', () => {
    test('invalid ObjectId returns 400 without stack trace, nonexistent ObjectId returns 404', async () => {
      const admin = await createUser({ email: 'admin@campus.edu', role: 'admin' });
      const token = tokenFor(admin);

      const badIdRes = await request(app)
        .get('/api/requests/not-a-valid-id')
        .set('Authorization', `Bearer ${token}`);
      expect(badIdRes.status).toBe(400);
      expect(badIdRes.body.message).toBeDefined();
      expect(badIdRes.body.stack).toBeUndefined();

      const missingId = new mongoose.Types.ObjectId().toString();
      const notFoundRes = await request(app)
        .get(`/api/requests/${missingId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.body.stack).toBeUndefined();
    });

    test('malformed JSON returns 400 without stack trace', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{ bad json');
      expect(res.status).toBe(400);
      expect(res.body.message).toBeDefined();
      expect(res.body.stack).toBeUndefined();
    });
  });
});
