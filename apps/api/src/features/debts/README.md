# Debt aggregation (DB-01)

`GET /api/groups/:groupId/debts` requires a bearer token and active membership of a visible
group. Invalid, inaccessible and archived groups return 404 `group_not_found`. The response is:

```json
{
  "groupId": "group-uuid",
  "myMemberId": "member-uuid",
  "receivable": "110000",
  "payable": "0",
  "debts": [
    {
      "payer": { "memberId": "payer-uuid", "userId": "user-uuid", "displayName": "Vũ", "avatarKey": null },
      "receiver": {
        "memberId": "member-uuid",
        "userId": "user-uuid",
        "displayName": "Phôn",
        "avatarKey": null
      },
      "amount": "110000"
    }
  ]
}
```

Amounts are strings of integer VND. Each row is one netted pair across all plans. The response
includes the whole group's pairs, including past members when their historical debt remains. The
caller totals are calculated from those same rows. An empty group returns zero totals and `[]`.
The `v_net_debts` view derives balances from current confirmed bills and subtracts valid settlements;
no draft bills or reversed settlements are counted. Plan filters and source-bill details are separate
DB-03 work and this endpoint does not yet expose them.
