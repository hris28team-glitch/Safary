# Security Specification & Payload-First Verification

## 1. Data Invariants
1. **PII Isolation**: `employees/{employeeId}` contains employee emails and departments and is readable/writable ONLY by verified administrators (`isAdmin()`). Public users can never list `employees`, `employee_directory`, `attendance`, `admins`, or `audit_logs`.
2. **Email-Hash Lookup**: `employee_directory/{emailHash}` uses a 64-character lowercase SHA-256 hex digest of the normalized email as the document ID, forbids `list`, and stores only `employeeId`, `displayName`, `isActive`, and `updatedAt` (no email or department PII).
3. **One Record Per Employee Per Day**: `attendance/{recordId}` enforces `recordId == incoming().employeeId + '_' + incoming().attendanceDate`. Duplicate check-in attempts fail at document creation.
4. **Active & Registered Employee Enforcement**: Public check-in requires `exists(employee_directory/{emailHash})` with `isActive == true` and matching `employeeId`.
5. **Server Timestamp Integrity**: Public check-in (`checkIn`, `createdAt`, `updatedAt`) and check-out (`checkOut`, `updatedAt`) MUST equal `request.time`. Browser-supplied timestamps are rejected.
6. **Terminal State Locking**: Once `checkOut != null` (`status == 'completed'`), only an authenticated administrator can modify the record, and corrections are logged to immutable `audit_logs`.
7. **GPS Bounds Validation**: Coordinates, when present, must satisfy `-90 <= lat <= 90`, `-180 <= lng <= 180`, and `0 <= accuracy <= 50000`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Public Employee List Scrape**: `list /employees` as unauthenticated user -> DENIED.
2. **Public Attendance List Scrape**: `list /attendance` as unauthenticated user -> DENIED.
3. **Public Directory Enumeration**: `list /employee_directory` as unauthenticated user -> DENIED.
4. **Unregistered Employee Check-In**: `create /attendance/fake-id_2026-12-01` with non-existent `emailHash` -> DENIED.
5. **Inactive Employee Check-In**: `create /attendance/{empId}_2026-12-01` when `employee_directory/{emailHash}.isActive == false` -> DENIED.
6. **Timestamp Spoofing on Check-In**: `create /attendance/{empId}_2026-12-01` with `checkIn` != `request.time` -> DENIED.
7. **Pre-Completed Check-In Bypass**: `create /attendance/{empId}_2026-12-01` with `status: 'completed'` or `checkOut != null` -> DENIED.
8. **Duplicate Check-Out / Post-Completion Tampering**: `update /attendance/{empId}_2026-12-01` when `existing().checkOut != null` as non-admin -> DENIED.
9. **Shadow / Ghost Field Injection**: `create /attendance/{empId}_2026-12-01` with extra key `isAdminOverride: true` -> DENIED.
10. **Invalid GPS Latitude**: `create /attendance/{empId}_2026-12-01` with `checkInLatitude: 145.0` -> DENIED.
11. **Privilege Escalation**: `create /admins/{uid}` by non-bootstrapped-super-admin -> DENIED.
12. **Audit Log Tampering**: `update` or `delete` on `/audit_logs/{logId}` even by admin -> DENIED.
