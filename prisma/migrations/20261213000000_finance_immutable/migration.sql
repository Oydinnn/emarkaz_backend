CREATE OR REPLACE FUNCTION finance_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% jadvalidagi yozuvni o''zgartirish yoki o''chirish mumkin emas', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_immutable"
BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW EXECUTE FUNCTION finance_immutable();

CREATE TRIGGER "Payment_no_delete"
BEFORE DELETE ON "Payment"
FOR EACH ROW EXECUTE FUNCTION finance_immutable();
