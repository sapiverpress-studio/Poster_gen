import {getStore} from '@netlify/blobs';
import {auditedListingIdsResponse} from '../../lib/audited-active-listing-ids.mjs';
export default req=>auditedListingIdsResponse(req,getStore('sapiver-poster-uploads'));
