CREATE TABLE `Arrangement` (
	`id` text PRIMARY KEY NOT NULL,
	`ensembleId` text NOT NULL,
	`title` text NOT NULL,
	`composer` text,
	`arranger` text,
	`runTime` integer,
	`notes` text,
	`status` text DEFAULT 'in_review' NOT NULL,
	`submittedBy` text,
	`approvedSongId` text,
	`createdAt` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`ensembleId`) REFERENCES `Ensemble`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submittedBy`) REFERENCES `User`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`approvedSongId`) REFERENCES `Song`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `Arrangement_ensembleId_idx` ON `Arrangement` (`ensembleId`);--> statement-breakpoint
CREATE INDEX `Arrangement_submittedBy_idx` ON `Arrangement` (`submittedBy`);--> statement-breakpoint
CREATE INDEX `Arrangement_approvedSongId_idx` ON `Arrangement` (`approvedSongId`);--> statement-breakpoint
CREATE TABLE `ArrangementComment` (
	`id` text PRIMARY KEY NOT NULL,
	`versionId` text NOT NULL,
	`userId` text,
	`kind` text DEFAULT 'feedback' NOT NULL,
	`content` text NOT NULL,
	`createdAt` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`versionId`) REFERENCES `ArrangementVersion`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `ArrangementComment_versionId_idx` ON `ArrangementComment` (`versionId`);--> statement-breakpoint
CREATE TABLE `ArrangementFile` (
	`id` text PRIMARY KEY NOT NULL,
	`versionId` text NOT NULL,
	`fileName` text NOT NULL,
	`label` text,
	`url` text NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`versionId`) REFERENCES `ArrangementVersion`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ArrangementFile_versionId_idx` ON `ArrangementFile` (`versionId`);--> statement-breakpoint
CREATE TABLE `ArrangementPart` (
	`id` text PRIMARY KEY NOT NULL,
	`arrangementId` text NOT NULL,
	`partId` text NOT NULL,
	FOREIGN KEY (`arrangementId`) REFERENCES `Arrangement`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`partId`) REFERENCES `Part`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ArrangementPart_arrangementId_partId_unique` ON `ArrangementPart` (`arrangementId`,`partId`);--> statement-breakpoint
CREATE INDEX `ArrangementPart_partId_idx` ON `ArrangementPart` (`partId`);--> statement-breakpoint
CREATE TABLE `ArrangementVersion` (
	`id` text PRIMARY KEY NOT NULL,
	`arrangementId` text NOT NULL,
	`versionNumber` integer NOT NULL,
	`notes` text,
	`uploadedBy` text,
	`uploadedAt` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`arrangementId`) REFERENCES `Arrangement`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploadedBy`) REFERENCES `User`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ArrangementVersion_arrangementId_versionNumber_unique` ON `ArrangementVersion` (`arrangementId`,`versionNumber`);--> statement-breakpoint
-- Hand-edited: drizzle-kit leaves out the quotes (GROUP is a SQLite keyword) and the delete rule.
ALTER TABLE `Ensemble` ADD `arrangementReviewGroupId` text REFERENCES `Group`(`id`) ON DELETE set null;