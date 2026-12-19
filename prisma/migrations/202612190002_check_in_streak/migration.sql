BEGIN;

CREATE TYPE "DailyCheckInRewardMode" AS ENUM ('FIXED', 'STREAK');

ALTER TABLE "DailyCheckInSettings"
  ADD COLUMN "rewardMode" "DailyCheckInRewardMode" NOT NULL DEFAULT 'FIXED',
  ADD COLUMN "streakRewards" BIGINT[] NOT NULL DEFAULT ARRAY[]::BIGINT[],
  ADD CONSTRAINT daily_check_in_streak_rewards_valid CHECK (
    ("rewardMode" = 'FIXED' OR cardinality("streakRewards") > 0)
    AND array_position("streakRewards", NULL) IS NULL
    AND 0 < ALL ("streakRewards")
  );

COMMIT;
