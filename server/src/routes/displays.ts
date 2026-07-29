// Display routes — CRUD + snapshot

import { Router } from 'express';
import { z } from 'zod';
import * as displayService from '../services/display.service.js';
import * as ticketService from '../services/ticket.service.js';
import * as adService from '../services/ad.service.js';
import { authMiddleware, requireRole } from '../middleware/auth.js';
import { isAppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { io } from '../index.js';
import { broadcastToArea } from '../socket/handler.js';

const router = Router();

const createSchema = z.object({
  name: z.string().min(1),
  areaId: z.number().int(),
  username: z.string().min(3),
  password: z.string().min(6),
  contentMode: z.enum(['ads', 'tv']).optional(),
  tvStreamUrl: z.string().url().optional().or(z.literal('')),
});

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  areaId: z.number().int().optional(),
  active: z.boolean().optional(),
  password: z.string().min(6).optional(),
  contentMode: z.enum(['ads', 'tv']).optional(),
  tvStreamUrl: z.string().url().optional().or(z.literal('')).or(z.literal(null)),
});

router.use(authMiddleware);

router.get('/', requireRole('admin', 'admin_manager'), async (_req, res) => {
  try {
    const result = await displayService.listDisplays();
    res.json(result);
  } catch (error) {
    if (isAppError(error)) return res.status(error.statusCode).json({ error: error.message });
    logger.error('List displays error', { module: 'displays', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/', requireRole('admin', 'admin_manager'), async (req, res) => {
  try {
    const data = createSchema.parse(req.body);
    const result = await displayService.createDisplay(data.name, data.areaId, data.username, data.password, data.contentMode, data.tvStreamUrl || undefined);
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Validation failed', details: error.errors });
    if (isAppError(error)) return res.status(error.statusCode).json({ error: error.message });
    logger.error('Create display error', { module: 'displays', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/:id', requireRole('admin', 'admin_manager'), async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const data = updateSchema.parse(req.body);
    const previous = await displayService.getDisplayById(id);
    const result = await displayService.updateDisplay(id, data);

    // Broadcast config change so the display app switches content without restarting
    const payload = {
      displayId: result.id,
      areaId: result.areaId,
      contentMode: result.contentMode,
      tvStreamUrl: result.tvStreamUrl,
      active: result.active,
    };
    broadcastToArea(io, result.areaId, 'display:config-updated', payload);
    // O aparelho ainda está na sala da área anterior quando a área muda
    if (previous.areaId !== result.areaId) {
      broadcastToArea(io, previous.areaId, 'display:config-updated', payload);
    }

    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Validation failed', details: error.errors });
    if (isAppError(error)) return res.status(error.statusCode).json({ error: error.message });
    logger.error('Update display error', { module: 'displays', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/:id', requireRole('admin', 'admin_manager'), async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    await displayService.deleteDisplay(id);
    res.json({ message: `Display ${id} deleted` });
  } catch (error) {
    if (isAppError(error)) return res.status(error.statusCode).json({ error: error.message });
    logger.error('Delete display error', { module: 'displays', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/displays/my-config — content configuration for the authenticated display device
router.get('/my-config', requireRole('display'), async (req, res) => {
  try {
    const userId = req.auth?.userId;
    if (!userId) return res.status(401).json({ error: 'Not authenticated' });

    const display = await displayService.getDisplayByUserId(userId);
    if (!display) return res.status(404).json({ error: 'Display config not found for this user' });

    res.json({
      displayId: display.id,
      name: display.name,
      areaId: display.areaId,
      active: display.active,
      contentMode: display.contentMode,
      tvStreamUrl: display.tvStreamUrl,
    });
  } catch (error) {
    if (isAppError(error)) return res.status(error.statusCode).json({ error: error.message });
    logger.error('Display my-config error', { module: 'displays', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/displays/my-snapshot — display's own snapshot (finds config by authenticated user)
router.get('/my-snapshot', requireRole('display'), async (req, res) => {
  try {
    const userId = req.auth?.userId;
    if (!userId) return res.status(401).json({ error: 'Not authenticated' });

    // Find display config by userId
    const displays = await displayService.listDisplays();
    const display = displays.find((d: any) => d.userId === userId);
    if (!display) return res.status(404).json({ error: 'Display config not found for this user' });

    const [currentInService, recentCalled, waitingCount, ads] = await Promise.all([
      ticketService.getCurrentInService(display.areaId),
      ticketService.getRecentCalled(display.areaId),
      ticketService.getWaitingCount(display.areaId),
      adService.getAdsForArea(display.areaId),
    ]);

    res.json({
      displayId: display.id,
      areaId: display.areaId,
      contentMode: display.contentMode,
      tvStreamUrl: display.tvStreamUrl,
      currentInService: currentInService ? {
        id: currentInService.id,
        number: currentInService.number,
        stationId: currentInService.stationId,
        stationName: '',
      } : null,
      recentCalled: recentCalled.map((t: any) => ({
        id: t.id,
        number: t.number,
        stationId: t.stationId,
        stationName: '',
      })),
      waitingCount,
      ads,
    });
  } catch (error) {
    if (isAppError(error)) return res.status(error.statusCode).json({ error: error.message });
    logger.error('Display my-snapshot error', { module: 'displays', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/displays/:id/snapshot — display state snapshot (display role)
router.get('/:id/snapshot', requireRole('display'), async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const display = await displayService.getDisplayById(id);

    const [currentInService, recentCalled, waitingCount, ads] = await Promise.all([
      ticketService.getCurrentInService(display.areaId),
      ticketService.getRecentCalled(display.areaId),
      ticketService.getWaitingCount(display.areaId),
      adService.getAdsForArea(display.areaId),
    ]);

    res.json({
      currentInService: currentInService ? {
        id: currentInService.id,
        number: currentInService.number,
        stationId: currentInService.stationId,
        stationName: '',
      } : null,
      recentCalled: recentCalled.map(t => ({
        id: t.id,
        number: t.number,
        stationId: t.stationId,
        stationName: '',
      })),
      waitingCount,
      ads,
    });
  } catch (error) {
    if (isAppError(error)) return res.status(error.statusCode).json({ error: error.message });
    logger.error('Display snapshot error', { module: 'displays', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;