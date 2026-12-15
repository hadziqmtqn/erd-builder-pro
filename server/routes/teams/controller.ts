import { Request as ExpressRequest, Response as ExpressResponse } from "express";

import { handleError } from "../../lib/utils.js";
import { isSsoAuthMode } from "../../lib/config.js";
import { TeamServiceError } from "./service.js";
import * as teams from "./service.js";

function actor(req: ExpressRequest) {
  const user = (req as any).user || {};
  return {
    userId: String(user.id || ""),
    isSuperAdmin: Boolean(user.isSuperAdmin || user.is_super_admin),
  };
}

function handleTeamError(res: ExpressResponse, error: unknown, fallback: string): void {
  if (error instanceof TeamServiceError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  handleError(res, error, fallback);
}

function requireLocalTeamManagement(): void {
  if (isSsoAuthMode()) {
    throw new TeamServiceError("CLOUD_TEAM_MANAGED_EXTERNALLY", 403, "Cloud Teams and members are managed from your ERDBPro account.");
  }
}

export async function list(_req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const current = actor(_req);
    res.json({ data: await teams.listTeams(current.userId, current.isSuperAdmin), locked: await teams.listLockedTeams(current.userId) });
  } catch (error) {
    handleTeamError(res, error, "Failed to fetch teams");
  }
}

export async function inventory(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const current = actor(req);
    res.json(await teams.listTeamInventory(current.isSuperAdmin));
  } catch (error) {
    handleTeamError(res, error, "Failed to fetch Team inventory");
  }
}

export async function get(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const current = actor(req);
    const team = await teams.getTeam(req.params.id, current.userId, current.isSuperAdmin);
    if (!team) {
      res.status(404).json({ error: "Team not found" });
      return;
    }
    res.json(team);
  } catch (error) {
    handleTeamError(res, error, "Failed to fetch team");
  }
}

export async function reviewIntegrity(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const current = actor(req);
    const review = await teams.reviewTeamIntegrity(req.params.id, current.isSuperAdmin);
    if (!review) { res.status(404).json({ error: "Team not found" }); return; }
    res.json(review);
  } catch (error) {
    handleTeamError(res, error, "Failed to review Team integrity");
  }
}

export async function quarantineTeam(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const quarantined = await teams.quarantineTeam(req.params.id, current.userId, current.isSuperAdmin);
    if (!quarantined) { res.status(404).json({ error: "Team not found" }); return; }
    res.json({ success: true });
  } catch (error) {
    handleTeamError(res, error, "Failed to quarantine Team");
  }
}

export async function quarantineMember(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const quarantined = await teams.quarantineMember(req.params.id, req.params.userId, current.userId, current.isSuperAdmin);
    if (!quarantined) { res.status(404).json({ error: "Team member not found" }); return; }
    res.json({ success: true });
  } catch (error) {
    handleTeamError(res, error, "Failed to quarantine Team member");
  }
}

export async function create(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const team = await teams.createTeam({
      name: req.body.name,
      userId: current.userId,
      isSuperAdmin: current.isSuperAdmin,
    });
    res.status(201).json(team);
  } catch (error) {
    handleTeamError(res, error, "Failed to create team");
  }
}

export async function update(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const team = await teams.updateTeam(req.params.id, req.body.name, current.userId, current.isSuperAdmin);
    if (!team) { res.status(404).json({ error: "Team not found" }); return; }
    res.json(team);
  } catch (error) {
    handleTeamError(res, error, "Failed to update Team");
  }
}

export async function changeStatus(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const changed = await teams.changeTeamStatus(req.params.id, req.body.status, current.userId, current.isSuperAdmin);
    if (!changed) { res.status(404).json({ error: "Team not found" }); return; }
    res.json({ success: true });
  } catch (error) {
    handleTeamError(res, error, "Failed to change Team status");
  }
}

export async function addMember(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const team = await teams.addMember(req.params.id, req.body.email, current.userId, current.isSuperAdmin, {
      name: req.body.name,
      password: req.body.password,
      role: req.body.role,
    });
    if (!team) {
      res.status(404).json({ error: "Team not found" });
      return;
    }
    res.status(201).json(team);
  } catch (error) {
    handleTeamError(res, error, "Failed to add team member");
  }
}

export async function updateMember(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const team = await teams.updateMemberRole(req.params.id, req.params.userId, req.body.role, current.userId, current.isSuperAdmin);
    if (!team) { res.status(404).json({ error: "Team member not found" }); return; }
    res.json(team);
  } catch (error) {
    handleTeamError(res, error, "Failed to update Team member");
  }
}

export async function removeMember(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const removed = await teams.removeMember(req.params.id, req.params.userId, current.userId, current.isSuperAdmin);
    if (!removed) {
      res.status(404).json({ error: "Team member not found" });
      return;
    }
    res.json({ success: true });
  } catch (error) {
    handleTeamError(res, error, "Failed to remove team member");
  }
}

export async function banMember(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    requireLocalTeamManagement();
    const current = actor(req);
    const banned = await teams.banMember(req.params.id, req.params.userId, current.userId, current.isSuperAdmin);
    if (!banned) { res.status(404).json({ error: "Team member not found" }); return; }
    res.json({ success: true });
  } catch (error) {
    handleTeamError(res, error, "Failed to ban Team member");
  }
}
