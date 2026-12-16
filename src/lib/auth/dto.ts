/** The only user shape that ever leaves the server. Built field by field; never spread a record. */
import type { Role } from './constants';
import type { UserRecord } from './types';

export type SafeUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  emailVerified: boolean;
  contactVerificationRequired: boolean;
};

export function toSafeUser(u: UserRecord): SafeUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    emailVerified: u.emailVerified === true,
    contactVerificationRequired: u.role === 'customer' && u.contactVerificationRequired === true,
  };
}