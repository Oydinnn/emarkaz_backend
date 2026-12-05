/*
  Warnings:

  - You are about to drop the column `email` on the `Student` table. All the data in the column will be lost.
  - You are about to drop the column `email` on the `Teacher` table. All the data in the column will be lost.
  - You are about to drop the column `email` on the `User` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "Student_branch_id_email_key";

-- DropIndex
DROP INDEX "Teacher_branch_id_email_key";

-- DropIndex
DROP INDEX "User_branch_id_email_key";

-- AlterTable
ALTER TABLE "Student" DROP COLUMN "email";

-- AlterTable
ALTER TABLE "Teacher" DROP COLUMN "email";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "email";
