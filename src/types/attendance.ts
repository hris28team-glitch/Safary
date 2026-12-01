import type { Timestamp } from 'firebase/firestore';

export type AttendanceStatus = 'present' | 'late' | 'completed';
export type DashboardDisplayStatus = AttendanceStatus | 'absent';

export interface Employee {
  id: string;
  fullName: string;
  email: string;
  emailHash: string;
  department: string;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface EmployeeDirectoryEntry {
  employeeId: string;
  displayName: string;
  isActive: boolean;
  updatedAt?: Timestamp | null;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  emailHash: string;
  employeeName: string;
  attendanceDate: string; // YYYY-MM-DD in Africa/Cairo
  checkIn: Timestamp | null;
  checkOut: Timestamp | null;
  checkInLatitude: number | null;
  checkInLongitude: number | null;
  checkInAccuracy: number | null;
  checkOutLatitude: number | null;
  checkOutLongitude: number | null;
  checkOutAccuracy: number | null;
  workingMinutes: number | null;
  status: AttendanceStatus;
  correctedByAdmin: boolean;
  correctionNote: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AttendanceSettings {
  companyName: string;
  workStartTime: string;
  workEndTime: string;
  gracePeriodMinutes: number;
  timezone: string;
  requireLocation: boolean;
  maxAccuracyMeters: number;
  updatedAt?: Timestamp | null;
}

export interface AdminUser {
  id: string;
  email: string;
  role: 'super_admin' | 'admin';
  createdAt?: Timestamp | null;
}

export interface AuditLog {
  id: string;
  attendanceId: string;
  employeeId: string;
  employeeName: string;
  attendanceDate: string;
  adminEmail: string;
  adminUid: string;
  reason: string;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  createdAt?: Timestamp | null;
}

export interface ServerTimeResponse {
  serverIso: string;
  serverMs: number;
  timezone: string;
  dateStr: string;
  timeStr: string;
  minutesSinceMidnight: number;
  arabicDate: string;
  arabicTime: string;
}

export const DEFAULT_SETTINGS: AttendanceSettings = {
  companyName: 'شركة سفاري لحلول الاعمال',
  workStartTime: '09:00',
  workEndTime: '17:00',
  gracePeriodMinutes: 15,
  timezone: 'Africa/Cairo',
  requireLocation: true,
  maxAccuracyMeters: 500,
};
