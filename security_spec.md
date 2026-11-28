# SwiftMove Logistics — Security Rules Specification

## Data Invariants
1. Customers can only read and update their own `/customers/{customerId}` document; no customer can list all customers or escalate to admin.
2. Admin privileges live exclusively in `/admins/{uid}` (read-only from client) and verified runtime email (`petarh225@gmail.com` with `email_verified == true`).
3. Customers can only list and read `/shipments/{shipmentId}` where `resource.data.customerUid == request.auth.uid`, and can only create shipment requests with `status == 'Requested'` and `progress == 10`.
4. Only verified admins can modify shipment statuses, locations, ETAs, tracking numbers, or milestone timelines, or write to `/tracking/{trackingId}` and `/siteContent/{docId}`.
5. Public `/tracking/{trackingId}` documents contain zero PII (`customerEmail`, `customerUid`, phone, address) and allow single-document `get` by tracking number while restricting `list` to admins.
6. Quote submissions require strict schema validation, start in `status == 'New'` with empty `quotedAmount` and `adminNotes`, and can only be read/listed by their owning customer or an admin.

## Dirty Dozen Verification Cases (Expected: PERMISSION_DENIED)
1. **Unauthenticated Customer Read**: `get /customers/uid123` without auth -> DENIED.
2. **Cross-Customer PII Read**: `get /customers/otherUid` signed in as `uid123` -> DENIED.
3. **Self-Admin Escalation**: `create /admins/uid123` signed in as `uid123` -> DENIED.
4. **Shadow Field Injection on Customer**: `create /customers/uid123` with extra field `{ role: 'admin' }` -> DENIED (`hasOnly` rejects).
5. **Unverified Email Admin Spoof**: `update /shipments/S1` with `email: 'petarh225@gmail.com'` and `email_verified: false` -> DENIED.
6. **Customer Status Tampering**: `update /shipments/S1` by owner changing `status: 'Delivered'` -> DENIED.
7. **Customer List Scraping**: `list /shipments` without `customerUid == request.auth.uid` filter -> DENIED.
8. **Customer Spoofing Another Owner on Create**: `create /shipments/S2` with `customerUid: 'victimUid'` -> DENIED.
9. **Tracking Collection Scraping**: `list /tracking` as anonymous or customer -> DENIED.
10. **Quote Pre-Approval Injection**: `create /quotes/Q1` with `status: 'Approved'` or `quotedAmount: '$1'` -> DENIED.
11. **Oversized Payload Poisoning**: `create /quotes/Q1` with `message.size() > 2500` or invalid `quoteId` -> DENIED.
12. **Unauthorized Site Content Defacement**: `update /siteContent/homepage` as non-admin -> DENIED.
