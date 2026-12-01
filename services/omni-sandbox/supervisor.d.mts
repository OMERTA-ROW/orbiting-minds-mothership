/* eslint-disable @typescript-eslint/no-explicit-any */
export function workerPrivilegeDrop(identity: { uid: number; gid: number }): string[];
export function startWorkspaceCommand(options: {
  parent: string;
  jobId: string;
  work: string;
  uid: number;
  gid: number;
  limits: any;
  command: string;
  ephemeral?: boolean;
  beforeStart?: (group: string) => void;
}): Promise<any>;
