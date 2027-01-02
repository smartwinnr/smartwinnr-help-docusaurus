---
id: how-to-edit-a-smartpath
title: "How to edit a SmartPath?"
description: "Edit an existing SmartPath to update its details, modify content, and adjust module settings as needed."
slug: how-to-edit-a-smartpath
sidebar_position: 999
last_update:
  date: 2027-01-01
  author: Sruthi Suresh
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
  privilege: smartpaths
tags: [smartpath, admin]
draft: false
---

> **At a glance** - Edit an existing SmartPath to update its details, modify content, and adjust module settings as needed. You can also control module access, milestones, tags, and completion settings.

You can edit an existing SmartPath at any time to update its details or modify its content. The fields you can edit include the SmartPath title, description, language, cover image, modules, and assignment settings.

Once batch users have started the SmartPath, you cannot remove existing modules from it.

## When to use this

Use this feature when you need to update the content or details of an existing SmartPath. This may include changing the title, description, or structure of the learning path.

- Update the SmartPath title, description, code, or branding.
- Add or reuse modules in the learning path.
- Change module access rules for learners.
- Adjust completion settings such as certificates, points, or email notifications.

## Before you start

Ensure you have the necessary permissions to edit SmartPaths. A SmartPath has no start or end date of its own. The schedule window belongs to each **batch**. To change dates, edit the batch, not the SmartPath.

## Steps

### 1. Navigate to SmartPaths

Go to **EDITOR > LEARNING AND KNOWLEDGE > SmartPaths > View All SmartPaths**.

### 2. Select the SmartPath

From the list of SmartPaths, locate the one you want to update.

### 3. Open edit mode

On the SmartPath card, click **Edit** in the bottom-right corner. You can also open a SmartPath and click **Edit SmartPath** in the top-right corner.

![sp listpage](/img/helpscout/authored/how-to-edit-a-smartpath-mycl75m6.png)

This opens the SmartPath in edit mode.

![thuhnjy](/img/helpscout/authored/how-to-edit-a-smartpath-mycl942j.png)

### 4. Update SmartPath basic details

On the first page, you can modify the following:

![dfg](/img/helpscout/authored/how-to-edit-a-smartpath-mycla8sl.png)

- **Title** — update the name of the SmartPath.
- **Description** — revise the summary or purpose.
- **Code** — uniquely identify the SmartPath.
- **Business Unit** — set the business unit for the SmartPath.
- **Add Translation** — add a translation if needed.
- **Cover Image** — upload a new image to visually represent the SmartPath.
- **Theme Color** — adjust the color for branding or differentiation.

In **More Options**, you can also update:

![fgh](/img/helpscout/authored/how-to-edit-a-smartpath-mycllrz0.png)

- **Course Type** — define the type of learning activity or delivery method for a module or course.
  1. None
     - No specific course type is assigned.
     - The course is not classified under any particular learning format.
  2. Classroom
     - Used for instructor-led, face-to-face training sessions.
     - Learners attend the training in a physical classroom or designated training location.
     - It helps identify the course as classroom-based training.
  3. Blended Learning
     - Combines classroom training and online learning.
     - Learners complete both instructor-led sessions and digital learning activities.
  4. ILT (Instructor-Led Training)
     - Refers to training conducted by an instructor or trainer.
     - Training can be delivered in person or through a virtual session.
     - Learners receive guidance and instruction from a trainer.
  5. E-Learning
     - Refers to online, self-paced learning.
     - Learners access digital learning content through the platform.
     - They can complete the learning activities at their own pace.
- **Module Requirement** — set whether the module is optional or mandatory.
  1. Optional
     - The module is not compulsory for learners.
     - Learners can choose whether to complete the module.
     - Completing this module is not required for overall SmartPath completion.
  2. Mandatory
     - The module is compulsory for learners.
     - Learners must complete the module as per the configured completion rules.
     - It is required for overall SmartPath completion.
- **Bucket Definition** — add a bucket definition if needed.

After making changes, click **Save** to apply the updates.

### 5. Update modules in the SmartPath

To modify the learning path structure, go to the path.

![sdfghj](/img/helpscout/authored/how-to-edit-a-smartpath-myclw59y.png)

Select **Add Modules** or use the module section within the SmartPath.

Use the available options to:

- **Add Modules** — include additional modules in the path.

![ertjhg](/img/helpscout/authored/how-to-edit-a-smartpath-myclxvuj.png)

There are two options available:

1. **Add New Module**
   - Select **Add New Module** to create a new module directly from the SmartPath creation page.
   - The system redirects you to the Module creation page.
   - Enter the required module details, such as **Title**, **Module Code**, **Business Unit**, and **Tags**, etc.
   - Add the required segments to the module.
   - Save the module.
   - Once saved, the module is added to the SmartPath.

![deyikhgfgh](/img/helpscout/authored/how-to-edit-a-smartpath-mycm2cae.png)

2. **Copy from Module Library**
   - Select **Copy from Module Library** to reuse an existing module.
   - The system displays the available modules in the Module Library.
   - Select the module you want to add to the SmartPath.
   - The selected module is copied and added to the SmartPath.
   - You can add multiple modules from the Module Library.
   - This option helps editors reuse existing modules instead of creating them again.

![copy from lib mod](/img/helpscout/authored/how-to-edit-a-smartpath-mycmba5u.png)

In the hamburger menu near each module, you can update module settings.

![hamburger near module](/img/helpscout/authored/how-to-edit-a-smartpath-mycmght2.png)

In SmartPath, each module has a hamburger menu, or three-dot menu, next to it. This menu provides the following options:

1. **Unlock**
   - Used to unlock a module.
   - Once unlocked, the module becomes accessible to learners, depending on the SmartPath lock settings.
   - It allows learners to access the module without waiting for the configured unlocking condition, if the option overrides that restriction.

![unlock](/img/helpscout/authored/how-to-edit-a-smartpath-mycsag5i.png)

Unlock Rules – Custom Rules  
You can configure unlock rules in three ways:

1. After Completing: The module unlocks only after the learner completes a specific segment.

2. After Scoring: The module unlocks only after the learner achieves the specified score in a particular segment.

3. Some Days After Enrollment: The module unlocks after a specified number of days from the learner’s enrollment date. You can select this option and set the required number of days.

2. **Milestone**
   - Used to mark a module's milestone in the SmartPath.
   - You can select a milestone for that particular module. Once the user completes the module, the user will achieve that milestone.

![milestone](/img/helpscout/authored/how-to-edit-a-smartpath-mycsikq1.png)

3. **Open in Module Gallery**
   - Used to open the selected module in the Module Gallery.
   - It allows the editor to view and access the module's details and content.
   - The editor can review the module from the Module Gallery.

4. **Delete Module**
   - Used to remove the selected module from the SmartPath.
   - Once deleted, the module no longer appears in that SmartPath.

![desdgyr](/img/helpscout/authored/how-to-edit-a-smartpath-mycsnrft.png)

- **Remove Modules** — delete modules that are no longer required. The system does not allow you to remove a module once any user has started it.

So in the segment hamburger we have 2 extra

![segemnthamburger](/img/helpscout/authored/how-to-edit-a-smartpath-mycsq6ou.png)

- **Make optional** — make this segment optional or required as needed.
- **Manage Points** — update or add points as needed.
- **Remove segment** — remove the segment.

### 6. Reconfigure module access rules

You can update the unlock rule if needed.

![unlock rules](/img/helpscout/authored/how-to-edit-a-smartpath-mycmdk20.png)

If a batch already exists for the SmartPath, select the batch while updating the module rules so the rules apply to the existing batch.

SmartPath Lock Settings control how and when learners can access modules and segments within a SmartPath.

1. **Step-by-Step Lock**
   - Learners must complete one segment before accessing the next segment.
   - Initially, only the first segment is available.
   - Once a segment is completed, the next segment becomes available.
   - Learners must follow the configured sequence.
   - This locking option works at the segment level.

2. **Module-Level Lock**
   - Learners must complete the entire first module before accessing the next module.
   - All segments within the available module can be accessed without following a particular sequence.
   - Once a module is completed, the next module becomes available.
   - Learners must follow the configured module sequence.
   - This locking option works at the module level.

3. **All Open**
   - All modules and segments are available to learners from the beginning.
   - There are no locking restrictions.
   - Learners can access modules and segments in any order.
   - Learners do not need to complete one module before accessing another.

4. **Set Days**
   - Editors can configure specific days for modules to become available.
   - Modules unlock according to the configured schedule.
   - Learners can access the modules based on their respective unlock days.
   - This option allows organizations to release learning content gradually.

5. **Custom Rules**
   - Allows editors to configure specific unlocking conditions for modules or segments.
   - Custom Rules must first be configured at the module or segment level.
   - Once configured, editors can add those rules to the SmartPath.
   - This option provides additional flexibility in controlling access to learning content.

In the tag page, you can update tags and resource tags and competences if needed.

![competecuy](/img/helpscout/authored/how-to-edit-a-smartpath-myctwu8j.png)

Under the Completion step in SmartPath, the following options are available:

![dvertificate](/img/helpscout/authored/how-to-edit-a-smartpath-mycn7ey7.png)

1. **Certificate on Completion**
   - Enables the system to issue a certificate to learners when they successfully complete the SmartPath.
   - Learners can receive a certificate after meeting the completion requirements.

![learner](/img/helpscout/authored/how-to-edit-a-smartpath-mycn8sef.png)

2. **Add Points to the Leaderboard**
   - Enables points to be added to the learner's leaderboard score upon completing the SmartPath.
   - These points contribute to the learner's leaderboard performance.

![lbpoints](/img/helpscout/authored/how-to-edit-a-smartpath-mycn9lkb.png)

3. **Email When a Learner Completes**
   - Enables an email notification when a learner completes the SmartPath.
   - This helps notify the configured recipients about the learner's completion.

![lbmanger revice](/img/helpscout/authored/how-to-edit-a-smartpath-mycnarr1.png)

So you can decide the persons who get completion mail. You can select learner or manager, or both. You can also send email as per groups. You can select people and save. If you want to send to any other email address that is not in the system, you can enter the email address in the column and save.

Note: These settings are used to define what happens after a learner completes the SmartPath.

## Tips

- Use **Add New Module** when you want to create content directly from the SmartPath workflow.
- Use **Copy from Module Library** when you want to reuse existing content across learning paths.
- Review the hamburger menu for each module to manage access, milestones, and module placement.
- Save after each set of changes to keep your updates in place.

## Things to know

- Once batch users have started the SmartPath, you cannot remove existing modules from it.
- A SmartPath has no start or end date of its own. The schedule window belongs to each **batch**.
- To change dates, edit the batch, not the SmartPath.
- If a batch already exists for the SmartPath, select the batch while updating the module rules so the rules apply to the existing batch.
- The system does not allow you to remove a module once any user has started it.
- These options are available in the hamburger menu of each module.
- To update the segments in a module, refer to the following article:

To Add/Remove the segments in a module, refer to the following article:

[How to Add/Remove segments in Module](https://help.smartwinnr.com/modules/smartpath/create-and-manage/how-to-add-remove-segments-in-module-added-to-smartpath)