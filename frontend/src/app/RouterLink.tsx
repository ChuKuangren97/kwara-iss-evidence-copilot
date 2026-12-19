import {Link} from 'react-router';
import type {ComponentProps} from 'react';

/** Astryx links pass `href`; React Router navigates in-app without a reload and leaves absolute URLs to the browser. */
export function RouterLink({href = '', ...rest}: Omit<ComponentProps<typeof Link>, 'to'> & {href?: string}) {
  return <Link to={href} {...rest} />;
}
