/* eslint-disable @typescript-eslint/no-explicit-any */
export const PROBE_SCRIPT: string;
export function readCgroupLimits(group: string, read?: (file: string) => number | null): any;
export function interpretProbe(input: {
  exitCode: number;
  stdout: string;
  serviceUid: number;
  serviceNamespaces: string[] | null;
  cgroupLimits: any;
}): { isolation: any; evidence: any };
export function bubblewrapHealthProbe(input: {
  parent: string;
  uid: number;
  gid: number;
  limits: any;
  start?: (opts: any) => Promise<any>;
  timeoutMs?: number;
}): Promise<{ isolation: any; evidence: any }>;
