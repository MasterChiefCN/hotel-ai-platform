-- 生成后按可用余额封顶扣费；amount 保留计价金额，settled 是实际扣除量。
-- 不修改已结算记录或账本，差额免收且不形成后续追扣。
ALTER TABLE "CreditReservation" DROP CONSTRAINT "reservation_valid_amount";
ALTER TABLE "CreditReservation" ADD CONSTRAINT "reservation_valid_amount" CHECK (
  ("billingMode" = 'RESERVED' AND "amount" > 0 AND "settled" >= 0 AND "settled" <= "amount") OR
  ("billingMode" = 'POSTPAID' AND "status" = 'SETTLED' AND "amount" >= 0 AND "settled" >= 0 AND "settled" <= "amount" AND "resolvedAt" IS NOT NULL)
);
