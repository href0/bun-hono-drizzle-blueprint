import { getRequestContext, setActor, type RequestContext } from '../context/request-context';

/** The partner proven by a valid signed request (`partnerAuth()`). */
export interface AuthenticatedPartner {
  readonly code: string;
}

/** Kept here, by request: the request context of the platform knows no partner (D103). */
const partners = new WeakMap<RequestContext, AuthenticatedPartner>();

export const getAuthenticatedPartner = (): AuthenticatedPartner | undefined => {
  const context = getRequestContext();
  return context && partners.get(context);
};

/**
 * Records the partner proven by a signed request: the actor becomes `partner:<code>` (audit
 * columns, logs). Throws outside a request, like `setActor`.
 */
export const setAuthenticatedPartner = (partner: AuthenticatedPartner): void => {
  setActor(`partner:${partner.code}`);
  const context = getRequestContext();
  if (context) partners.set(context, partner);
};
