---
id: 696c7d311e938328836da344
title: How to Add/Remove segments in Module added to SmartPath?
description: Change the segments of a module, then update every SmartPath that uses it from the module page.
slug: how-to-add-remove-segments-in-module-added-to-smartpath
sidebar_position: 999
last_update:
  date: 2027-01-02
  author: Sruthi Suresh
customProps:
  owner: jazz.k@smartwinnr.com
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [smartpath, admin]
draft: false
---

> **At a glance** - Change a module's segments, then update the SmartPaths that use it from the module page.

Use this article when you need to change the segments in a module that is already used in a SmartPath. You can add, remove, or reorder segments in the module, then push those changes to the SmartPaths that use it. You can update all SmartPaths that use the module from the module page, or update one SmartPath at a time from its own page.

## When to use this

Use this when a module is already part of one or more SmartPaths. Your changes affect learners only after you update the SmartPath.

- Add new segments to improve the module.
- Remove outdated segments from the module.
- Reorder segments to change the learning flow.
- Review which SmartPaths use the module before you update them.

Use this when you want quiz changes in a module to follow the quiz review and release flow before they appear in SmartPaths. If a quiz in the module is still in draft or review, you cannot add the module to a SmartPath or update SmartPaths from the module until that quiz is released.

Use this when you need to control who can see and edit a module. Editors can work only with modules in their own division, and a module can also be shared with all editors in the division or limited to selected editors.

## Steps

### 1. Open the module

Go to **EDITOR > LEARNING AND KNOWLEDGE > SmartPaths > View All Modules**. Select the module you want to change.

![open pahge](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycuglx6.png)

### 2. Edit the module

Click **Edit module** in the top-right corner.

![pageshowedit](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycuik1e.png)

Go to the path step from there, then add, remove, or reorder segments.

![segment](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycuksxq.png)

To add a segment, use the **Add segment** button in the top-right corner. Choose the segment you want to create, then click **Continue**.

![addsegmnet](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycuo9tp.png)

You can choose an existing segment or create a new one.

![exist](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycuq8jx.png)

Select what you need, then click **Continue**. Create the segment, and it gets added to the module.

### 3. Review the SmartPaths that use it

The **Used in SmartPaths** panel at the top of the module page lists the SmartPaths that use the module. Click **Show** to see each one.

![earlier new](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycuww4s.png)

- **Earlier version** means the SmartPath does not have your latest changes yet. **Differences** shows what the update changes, such as "1 segment removed."
- **Latest version** means the SmartPath is already up to date.

You can click **Update**.

![updatebutton](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycuyv3t.png)

The system shows a pop-up with the changes. Review it, then click **Update** so the latest changes appear in the SmartPaths too.

![what changes](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycv1fdw.png)

### 4. Update a single SmartPath

Go to that SmartPath, then open the **Path** step. Click **Update from Library**.

![descrd](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycvxlvo.png)

If a module is limited to selected editors, only those editors can add it to a SmartPath or update SmartPaths from that module.

## How to see who changed a module or updated a SmartPath

Go to **ADMIN > Audit Log**. Choose **Module** in the **Type** field to see module changes, such as segments added, removed, or reordered. Choose **SmartPath** to see updates. Each update shows where it was made, the segments added and removed, and how many learner records were updated.

![Audit Log entries for module changes and SmartPath updates](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-audit-log.png)

## Making a segment optional instead of removing it

If you only want to stop enforcing a segment for a live SmartPath, you do not have to delete it. Open the SmartPath's segment view and use the **Update Optional Segments** option, available when enabled for your organization, to change each segment's **Is Mandatory?** flag. Optional segments stay visible to learners but no longer block completion.

![sdfgh](/img/helpscout/authored/how-to-add-remove-segments-in-module-added-to-smartpath-mycvewrr.png)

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

## Tips

- Use **Used in SmartPaths** to check every SmartPath affected by a module change.
- Review the pop-up before you click **Update** to confirm the segment changes.
- Use **Update from Library** when you want to refresh one SmartPath only.
- Use **Update Optional Segments** when you want to keep a segment visible without making it mandatory.

## Things to know

:::note
If a quiz in the module is still in draft or review, you cannot add the module to a SmartPath or update SmartPaths from the module until that quiz is released.
:::

:::note
Editors can work only with modules in their own division. A module can also be shared with all editors in the division or limited to selected editors.
:::

:::note
If a module is limited to selected editors, only those editors can add it to a SmartPath or update SmartPaths from that module.
:::

:::note
An update adds and removes segments of these types: Quiz, SmartFeed, Coaching, Survey, Form, Scorm Course, Learning Session, Action Item, Assignment, and Attestation.
:::

:::note
Changes made inside an item in the module, such as editing a quiz's questions, are not copied by an update. Each SmartPath keeps its own copy of the items it already has.
:::