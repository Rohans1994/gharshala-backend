import type { Request, Response } from 'express';
import { sendCreated, sendData } from '../../utils/http';
import type { CreateDemoBookingBody, SlotsQuery } from './demoBookings.schemas';
import * as service from './demoBookings.service';

export async function listSlots(_req: Request, res: Response) {
  const { date } = res.locals.query as SlotsQuery;
  sendData(res, await service.listDemoSlots(date));
}

export async function createBooking(req: Request<unknown, unknown, CreateDemoBookingBody>, res: Response) {
  sendCreated(res, await service.createDemoBooking(req.body));
}
