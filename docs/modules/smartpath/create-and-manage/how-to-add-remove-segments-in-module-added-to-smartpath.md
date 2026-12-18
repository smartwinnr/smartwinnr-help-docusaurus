---
id: 696c7d311e938328836da344
title: How to Add/Remove segments in Module added to SmartPath?
description: Change the segments of a module, then update every SmartPath that uses it from the module page.
slug: how-to-add-remove-segments-in-module-added-to-smartpath
sidebar_position: 297
last_update:
  date: 2026-12-18
  author: release-pipeline@smartwinnr.com
source:
  helpscout_id: 696c7d311e938328836da344
  helpscout_url: >-
    https://help.smartwinnr.com/article/297-how-to-update-add-remove-segments-from-module-in-smartpath
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags:
  - smartpath
  - admin
draft: true
---
{/* release-draft: tag=v3.61.23 issue=10149 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10149 rev=1eb37527a87f */}
{/* release-draft: tag=v3.61.21 issue=10137 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10137 rev=b3ea3fca32e7 */}
{/* release-update: issue=10149 summary="Adds module access and division-based visibility rules for SmartPath modules." */}
{/* release-update: issue=10137 summary="Adds the quiz review and release behavior that now applies to module quizzes before SmartPaths can copy them." */}

> **At a glance** - Change a module's segments, then update the SmartPaths that use it from the module page.

You can add, remove, or reorder the segments of a module at any time. Each SmartPath keeps the version of the module it was built with. Your changes reach a SmartPath only when you update it. You can update every SmartPath that uses the module from the module page. You can also update a single SmartPath from its own page.

## When to use this

Use this when a module is already part of a SmartPath. Learners who are still taking the SmartPath then get your changes. For example:

- You added new segments to improve the module.
- You removed outdated segments.
- You reordered the segments.

Updating is optional. A SmartPath that you do not update keeps working with its current version of the module.

Use this when you also want quiz changes in a module to go through the quiz review and release lifecycle before they are copied into SmartPaths. If a quiz in the module is still in draft or review, you cannot add the module to a SmartPath or update SmartPaths from the module until that quiz is released.

Use this when you need to control who can see and edit a module. Editors can work only with modules in their own division, and a module can also be shared with all editors in the division or limited to selected editors.

## How to change a module and update its SmartPaths

### 1. Open the module

Go to **EDITOR > LEARNING AND KNOWLEDGE > SmartPaths > View All Modules**. Select the module you want to change.

### 2. Make your changes

Click **Edit module** at the top right corner, then add, remove, or reorder segments.

![The Edit module option at the top right corner of the module page](/img/helpscout/editors/how-to-add-remove-segments-in-module-added-to-smartpath-1.png)

### 3. See which SmartPaths use the module

The **Used in SmartPaths.** panel at the top of the module page lists the SmartPaths that use the module. Click **Show** to see each one.

- **Earlier version** means the SmartPath does not have your latest changes yet. **Differences** tells you what an update would change, for example "1 segment removed."
- **Latest version** means the SmartPath is already up to date.
- **Cannot be updated** shows the reason, for example that the SmartPath is archived.

![The Used in SmartPaths panel with three SmartPaths on an earlier version of the module](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-panel-earlier-version.png)

The module page also shows each quiz's lifecycle stage. If a quiz is still in draft or review, the module page blocks adding the module to a SmartPath and updating SmartPaths from the module, and the message names the quiz.

### 4. Update one SmartPath or all of them

Click **Update** next to a SmartPath, or click **Update all** to update every SmartPath you can update.

### 5. Review and confirm

A confirmation shows the SmartPaths you chose and what will change:

- **What happens** describes the effect on learners. For example, learners who started a removed segment lose their progress on it.
- **What stays the same** lists what the update leaves alone, such as learners who already finished the SmartPath.
- **Not included** lists any SmartPath that will not be updated, with the reason.

Click **Update these SmartPaths** (or **Update this SmartPath**) to confirm, or **Cancel** to change nothing.

![The confirmation for updating several SmartPaths](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-confirm-update.png)

> **Note**: An update cannot be undone.

### 6. Check the result

The update runs in the background, so you can leave the page and come back. When it finishes, you see **Update finished** and each SmartPath shows **Latest version**. If a SmartPath could not be updated, its row shows the reason.

![Every SmartPath now has the latest version of the module](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-panel-latest-version.png)

The module list shows a badge for each module that tells you whether it is shared with everyone, limited to selected editors, or private to the creator.

## How to update a single SmartPath from its own page

You can also update one SmartPath without opening the module. When one of its modules has changed, a notice appears at the top of the SmartPath page. It sums up what an update would do. The SmartPath name is also marked **Earlier version**. Click **Review update**, check the confirmation and click **Update SmartPath**. The notice goes away once the SmartPath has the latest version.

Some SmartPaths cannot be updated, for example archived ones. For these, the notice says why and what to do instead.

![The notice on a SmartPath page whose modules have changed, with the Review update button](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-review-update-notice.png)

If a module is limited to selected editors, only those editors can add it to a SmartPath or update SmartPaths from that module.

## Who can update a SmartPath

- Editors can update the SmartPaths they own.
- Users whose permission set includes **Enable Sync** for SmartPaths can update any SmartPath they can open.

If you cannot update a SmartPath, its row on the module page shows who owns it.

Only the person who created a module can delete it.

## How to see who changed a module or updated a SmartPath

Go to **ADMIN > Audit Log**. Choose the **Type** "Module" to see module changes, such as segments added, removed, or reordered. Choose "SmartPath" to see updates. Each update lists where it was made, the segments added and removed, and how many learner records were updated.

![Audit Log entries for module changes and SmartPath updates](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-audit-log.png)

## Making a segment optional instead of removing it

If you only want to stop enforcing a segment for a live SmartPath, you do not have to delete it. Open the SmartPath's segment view and use the **Update Optional Segments** option (available when enabled for your organization) to change each segment's **Is Mandatory?** flag. Optional segments stay visible to learners but no longer block completion.

![the Update Segments pop-up showing the Is Mandatory toggle per segment ](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mrpxhusr.png)

## Which segment types are updated

An update adds and removes segments of these types:

- Quiz
- SmartFeed
- Coaching
- Survey
- Form
- Scorm Course
- Learning Session
- Action Item
- Assignment
- Attestation

Changes made inside an item in the module, such as editing a quiz's questions, are not copied by an update. Each SmartPath keeps its own copy of the items it already has.

Module quizzes are included only after they are released through the quiz lifecycle. Quizzes already copied into SmartPaths, competition quizzes, and event quizzes are not affected by this review and release flow.

## What happens to scores and completion

For users who haven't completed the module yet, their score and completion status are updated to match the new segments. Removing a segment a learner had completed also subtracts its points from their score, and can move them back to In Progress. For learners who have already completed the SmartPath, the completion status and scores will remain unchanged. Batches whose end date has passed are not updated. This ensures accurate tracking of learner progress.

An update also changes the segment order. When you reorder segments in the module, the SmartPath and its learners' records follow the new order.

These changes are not applied by an update:

- Editing an existing segment's access rules (e.g., visibility conditions, prerequisites) is not copied to SmartPaths that already have the segment. Rules attached to newly added segments are carried over when those segments are added.
- A new Learning Session is not added to the existing batches of a SmartPath. It is included in batches created after the update.

## Things to know

- This applies only when your organization uses a quiz lifecycle.
- A module quiz created before this change is treated as released.
- Releasing a module quiz does not assign it to anyone.
- A module quiz duplicated from a released library quiz starts released.
- Form templates are not included yet.

- Editors can open, edit, and add only the SmartPath modules that belong to their own division.
- A module can be shared with all editors in a division or limited to selected editors from the module's access settings.
- Existing modules stay available to all editors in their division.
- Organization admins and global editors of the division can always access the module.
- SmartPaths that already use a module are not affected by access changes.
- Items inside a limited module can still be edited from their own pages.
