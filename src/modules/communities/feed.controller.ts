import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { validatedQuery } from '../../middleware/validate';
import { sendCreated, sendData } from '../../utils/http';
import type {
  AdminCommentParams,
  AdminContentQuery,
  AdminMeetupParams,
  AdminMeetupStatusBody,
  AdminModerateBody,
  AdminPostParams,
  MarkReadBody,
  NotificationsQuery,
  CancelMeetupBody,
  CreateMeetupBody,
  HostDecisionBody,
  HostDescriptionBody,
  HostRequestParams,
  MeetupListQuery,
  MeetupParams,
  RsvpBody,
  UpdateMeetupBody,
  AdminReportActionBody,
  AdminReportsQuery,
  CircleParams,
  CommentParams,
  CreateCommentBody,
  CreatePostBody,
  FeedQuery,
  ModerateBody,
  PinBody,
  PostParams,
  ReportBody,
  UpdateTextBody,
} from './feed.schemas';
import * as adminContent from './adminCircleContent.service';
import * as feed from './feed.service';
import * as hostActivity from './hostActivity.service';
import * as notifications from './notifications.service';
import * as host from './host.service';
import * as meetups from './meetups.service';

const me = (req: Request) => requireAuth(req).sub;

// ---- Parent: feed -------------------------------------------------------------------------

export async function getFeed(req: Request<CircleParams>, res: Response) {
  sendData(res, await feed.getFeed(me(req), req.params.circleId, validatedQuery<FeedQuery>(res)?.before));
}

export async function acceptGuidelines(req: Request, res: Response) {
  sendData(res, await feed.acceptGuidelines(me(req)));
}

export async function uploadPhoto(req: Request<CircleParams>, res: Response) {
  sendCreated(
    res,
    await feed.uploadPostPhoto(me(req), req.params.circleId, { contentType: req.headers['content-type'], body: req.body })
  );
}

export async function createPost(req: Request<CircleParams, unknown, CreatePostBody>, res: Response) {
  sendCreated(res, await feed.createPost(me(req), req.params.circleId, req.body));
}

export async function updatePost(req: Request<PostParams, unknown, UpdateTextBody>, res: Response) {
  sendData(res, await feed.updatePost(me(req), req.params.circleId, req.params.postId, req.body));
}

export async function deletePost(req: Request<PostParams>, res: Response) {
  sendData(res, await feed.deletePost(me(req), req.params.circleId, req.params.postId));
}

export async function pinPost(req: Request<PostParams, unknown, PinBody>, res: Response) {
  sendData(res, await feed.pinPost(me(req), req.params.circleId, req.params.postId, req.body.pinned));
}

export async function moderatePost(req: Request<PostParams, unknown, ModerateBody>, res: Response) {
  sendData(res, await feed.moderatePost(me(req), req.params.circleId, req.params.postId, req.body));
}

export async function createComment(req: Request<PostParams, unknown, CreateCommentBody>, res: Response) {
  sendCreated(res, await feed.createComment(me(req), req.params.circleId, req.params.postId, req.body));
}

export async function updateComment(req: Request<CommentParams, unknown, UpdateTextBody>, res: Response) {
  const { circleId, postId, commentId } = req.params;
  sendData(res, await feed.updateComment(me(req), circleId, postId, commentId, req.body));
}

export async function deleteComment(req: Request<CommentParams>, res: Response) {
  const { circleId, postId, commentId } = req.params;
  sendData(res, await feed.deleteComment(me(req), circleId, postId, commentId));
}

export async function moderateComment(req: Request<CommentParams, unknown, ModerateBody>, res: Response) {
  const { circleId, postId, commentId } = req.params;
  sendData(res, await feed.moderateComment(me(req), circleId, postId, commentId, req.body));
}

export async function report(req: Request<CircleParams, unknown, ReportBody>, res: Response) {
  sendCreated(res, await feed.reportContent(me(req), req.params.circleId, req.body));
}

// ---- Parent: meetups ----------------------------------------------------------------------

export async function listMeetups(req: Request<CircleParams>, res: Response) {
  sendData(res, await meetups.listMeetups(me(req), req.params.circleId, validatedQuery<MeetupListQuery>(res)?.scope ?? 'upcoming'));
}

export async function myMeetups(req: Request, res: Response) {
  sendData(res, await meetups.myUpcomingMeetups(me(req)));
}

export async function createMeetup(req: Request<CircleParams, unknown, CreateMeetupBody>, res: Response) {
  sendCreated(res, await meetups.createMeetup(me(req), req.params.circleId, req.body));
}

export async function updateMeetup(req: Request<MeetupParams, unknown, UpdateMeetupBody>, res: Response) {
  sendData(res, await meetups.updateMeetup(me(req), req.params.circleId, req.params.meetupId, req.body));
}

export async function cancelMeetup(req: Request<MeetupParams, unknown, CancelMeetupBody>, res: Response) {
  sendData(res, await meetups.cancelMeetup(me(req), req.params.circleId, req.params.meetupId, req.body.reason));
}

export async function rsvpMeetup(req: Request<MeetupParams, unknown, RsvpBody>, res: Response) {
  sendData(res, await meetups.rsvpMeetup(me(req), req.params.circleId, req.params.meetupId, req.body));
}

// ---- Parent: host tools -------------------------------------------------------------------

export async function hostCircle(req: Request<CircleParams>, res: Response) {
  sendData(res, await host.hostCircle(me(req), req.params.circleId));
}

export async function hostDecide(req: Request<HostRequestParams, unknown, HostDecisionBody>, res: Response) {
  sendData(res, await host.hostDecideRequest(me(req), req.params.circleId, req.params.memberId, req.body.action));
}

export async function hostDescription(req: Request<CircleParams, unknown, HostDescriptionBody>, res: Response) {
  sendData(res, await host.hostUpdateDescription(me(req), req.params.circleId, req.body.description));
}

// ---- Parent: members directory + notifications ---------------------------------------------

export async function circleMembers(req: Request<CircleParams>, res: Response) {
  sendData(res, await host.circleDirectory(me(req), req.params.circleId));
}

export async function listNotifications(req: Request, res: Response) {
  sendData(res, await notifications.listNotifications(me(req), validatedQuery<NotificationsQuery>(res)?.before));
}

export async function unreadNotifications(req: Request, res: Response) {
  sendData(res, { unreadCount: await notifications.unreadCount(me(req)) });
}

export async function markNotificationsRead(req: Request<Record<string, string>, unknown, MarkReadBody>, res: Response) {
  sendData(res, await notifications.markRead(me(req), req.body));
}

// ---- Admin: circle content + host activity --------------------------------------------------

const adminLabel = (req: Request) => {
  const auth = requireAuth(req);
  return `admin:${String(auth.email || auth.sub).slice(0, 50)}`;
};

export async function adminCirclePosts(req: Request<CircleParams>, res: Response) {
  requireAuth(req);
  sendData(res, await adminContent.listCirclePosts(req.params.circleId, validatedQuery<AdminContentQuery>(res)?.before));
}

export async function adminModeratePost(req: Request<AdminPostParams, unknown, AdminModerateBody>, res: Response) {
  sendData(
    res,
    await adminContent.moderatePostAsAdmin({ ...req.params, ...req.body, adminLabel: adminLabel(req) })
  );
}

export async function adminModerateComment(req: Request<AdminCommentParams, unknown, AdminModerateBody>, res: Response) {
  sendData(
    res,
    await adminContent.moderateCommentAsAdmin({ ...req.params, ...req.body, adminLabel: adminLabel(req) })
  );
}

export async function adminCircleMeetups(req: Request<CircleParams>, res: Response) {
  requireAuth(req);
  sendData(res, await adminContent.listCircleMeetups(req.params.circleId));
}

export async function adminMeetupStatus(req: Request<AdminMeetupParams, unknown, AdminMeetupStatusBody>, res: Response) {
  sendData(
    res,
    await adminContent.setMeetupStatusAsAdmin({ ...req.params, ...req.body, adminLabel: adminLabel(req) })
  );
}

export async function adminHostActivity(req: Request<CircleParams>, res: Response) {
  requireAuth(req);
  sendData(res, await hostActivity.listHostActivity(req.params.circleId, validatedQuery<AdminContentQuery>(res)?.before));
}

// ---- Admin: report queue ------------------------------------------------------------------

export async function adminListReports(req: Request, res: Response) {
  requireAuth(req);
  sendData(res, await feed.listReportsForAdmin(validatedQuery<AdminReportsQuery>(res)?.status ?? 'open'));
}

export async function adminActOnReports(req: Request<Record<string, string>, unknown, AdminReportActionBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(
    res,
    await feed.actOnReports({ ...req.body, adminLabel: `admin:${String(auth.email || auth.sub).slice(0, 50)}` })
  );
}
