CREATE TABLE `ArrangementFile` (
	`id` text PRIMARY KEY NOT NULL,
	`versionId` text NOT NULL,
	`fileName` text NOT NULL,
	`url` text NOT NULL,
	FOREIGN KEY (`versionId`) REFERENCES `ArrangementVersion`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ArrangementFile_versionId_idx` ON `ArrangementFile` (`versionId`);--> statement-breakpoint
ALTER TABLE `ArrangementComment` ADD `kind` text DEFAULT 'feedback' NOT NULL;--> statement-breakpoint
-- Hand-added: each version's one file becomes a row of its own. It keeps the version's ID, so links
-- to /arrangement-files/<id> still work.
INSERT INTO `ArrangementFile` (`id`, `versionId`, `fileName`, `url`) SELECT `id`, `id`, `fileName`, `url` FROM `ArrangementVersion`;--> statement-breakpoint
ALTER TABLE `ArrangementVersion` DROP COLUMN `fileName`;--> statement-breakpoint
ALTER TABLE `ArrangementVersion` DROP COLUMN `url`;