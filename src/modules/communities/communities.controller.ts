import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { sendCreated, sendData } from '../../utils/http';
import type {
  CircleIdParams,
  CircleMemberParams,
  MemberActionBody,
  PlanCirclesBody,
  UpdateCircleBody,
} from './communities.schemas';
import * as communities from './communities.service';

// ---- Admin ---------------------------------------------------------------------------------

export async function listCircles(req: Request, res: Response) {
  requireAuth(req);
  sendData(res, await communities.listCirclesForAdmin());
}

/** Preview: which new circles would be suggested (nothing is saved). */
export async function planCircles(req: Request<Record<string, string>, unknown, PlanCirclesBody>, res: Response) {
  requireAuth(req);
  sendData(res, await communities.planNewCircles(req.body));
}

/** Saves the suggested circles as 'proposed'. */
export async function generateCircles(req: Request<Record<string, string>, unknown, PlanCirclesBody>, res: Response) {
  const auth = requireAuth(req);
  const createdBy = `admin:${String(auth.email || auth.sub).slice(0, 50)}`;
  sendCreated(res, await communities.generateCircles({ ...req.body, createdBy }));
}

export async function updateCircle(req: Request<CircleIdParams, unknown, UpdateCircleBody>, res: Response) {
  requireAuth(req);
  sendData(res, await communities.updateCircle(req.params.circleId, req.body));
}

export async function listMembers(req: Request<CircleIdParams>, res: Response) {
  requireAuth(req);
  sendData(res, await communities.listCircleMembers(req.params.circleId));
}

/** Approve / decline a join request, remove / restore a member, or change host role. */
export async function decideMember(req: Request<CircleMemberParams, unknown, MemberActionBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(
    res,
    await communities.decideCircleMember({
      circleId: req.params.circleId,
      memberId: req.params.memberId,
      body: req.body,
      decidedBy: `admin:${String(auth.email || auth.sub).slice(0, 50)}`,
    })
  );
}

// ---- Parents -------------------------------------------------------------------------------

export async function myCircles(req: Request, res: Response) {
  sendData(res, await communities.circlesForParent(requireAuth(req).sub));
}

export async function joinCircle(req: Request<CircleIdParams>, res: Response) {
  sendData(res, await communities.joinCircle(requireAuth(req).sub, req.params.circleId));
}

export async function leaveCircle(req: Request<CircleIdParams>, res: Response) {
  sendData(res, await communities.leaveCircle(requireAuth(req).sub, req.params.circleId));
}
