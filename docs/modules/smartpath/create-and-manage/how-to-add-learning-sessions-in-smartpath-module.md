---
id: 60a645beeb3af44cc120aa6d
title: How to add Learning Sessions In SmartPath Module?
description: >-
  Your SmartPaths can be enhanced with Learning Sessions to provide scheduled
  instructor-led or facilitated activities as part of the learning journey.
slug: how-to-add-learning-sessions-in-smartpath-module
sidebar_position: 242
last_update:
  date: 2027-01-02
  author: Sruthi Suresh
source:
  helpscout_id: 60a645beeb3af44cc120aa6d
  helpscout_url: >-
    https://help.smartwinnr.com/article/242-how-to-add-learning-sessions-in-smartpath
customProps:
  owner: sruthi.suresh@smartwinnr.com
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags:
  - smartpath
  - admin
draft: false
---

> **At a glance** - Add a Learning Session to a SmartPath module when you want to include a scheduled instructor-led or facilitated activity in the learning journey. You can create either a classroom session or a virtual session, and you can optionally send a calendar invitation.

SmartWinnr supports two types of Learning Sessions:

* **Classroom Session** - an offline session. You schedule the training in SmartWinnr, and learners attend in person at the given location.
* **Virtual Session** - an online session conducted on a platform like Zoom, Microsoft Teams, or Google Meet. You schedule it through SmartWinnr with a join link.

## Before you start

Learning Sessions are created inside a **SmartPath module**, the same way you add quiz, survey, or SmartFeed segments. A single module can mix Learning Sessions with other segment types.

## Steps

### 1. Open your module

Go to **EDITOR > LEARNING AND KNOWLEDGE > SmartPaths > View All Modules**. Create a new module or select the module where you want to add the session.

![ere](/img/helpscout/authored/how-to-add-learning-sessions-in-smartpath-module-mye515ia.png)

### 2. Add a segment

In the module's segments step, click **Add Segment** in the top-right corner.

![rt](/img/helpscout/authored/how-to-add-learning-sessions-in-smartpath-module-mye51mxy.png)

### 3. Choose the Learning Session segment type

In the **Add a segment** menu, choose **Learning Session**.

![fg](/img/helpscout/authored/how-to-add-learning-sessions-in-smartpath-module-mye52blk.png)

### 4. Name and give details

Here, you can select the segment type and enter the segment name, point on completion, and duration. You can also set the session details here.

![details](/img/helpscout/authored/how-to-add-learning-sessions-in-smartpath-module-mye5jdes.png)

The session setup page opens. Enter:

* **Title** - the session name learners see.
* **Description** - details about the training, if needed.
* **Image** - an optional cover image for the session.
* **Session Type** - choose one:
  * **Virtual Session:** the training happens online. Later, at batch creation, the system asks for the meeting link, such as Microsoft Teams or Google Meet.
  * **Classroom Session:** the trainer and learners meet in a classroom or conference hall. Later, at batch creation, the system asks for the session location.

![Session details form with Title, Description, and Session type](/img/helpscout/editors/how-to-add-learning-sessions-in-smartpath-module-5.jpg)

### 5. Send a calendar invitation

Enable **Send Calendar Invitation** so learners receive the session in their calendar and can plan ahead.

![You can also send a calendar invitation for the scheduled training session. Enable the Send Calendar Invitation option to send the invitation.](/img/helpscout/editors/how-to-add-learning-sessions-in-smartpath-module-6.jpg)

When enabled, learners receive an invitation based on the session details provided in the **SmartPath Batch**:

![When the Editor enables the calendar invite, the user receives the invitation based on the session details provided in the SmartPath Batch.](/img/helpscout/editors/how-to-add-learning-sessions-in-smartpath-module-7.png)

When the batch includes a live session, the calendar invite email uses the SmartWinnr email design with your organization's logo and brand color, a session details box, and the new footer. The email includes the session date and time with time zone, the location or **Virtual Session**, and the instructors. For virtual sessions, it also includes a **Join the session** button. The message wording changes based on who receives it: learners are invited to attend, instructors are told they are teaching the session and how many learners are invited, and the admin who scheduled the batch is told the session has been scheduled. Each session invite goes only to that session's instructors.

### 6. Save

Click **Save** to finish creating the Learning Session.

![last](/img/helpscout/authored/how-to-add-learning-sessions-in-smartpath-module-mye54t7x.png)

## Tips

- Use **Learning Session** when your SmartPath includes instructor-led or facilitated learning.
- Choose **Virtual Session** for online delivery and **Classroom Session** for in-person training.
- Enable **Send Calendar Invitation** when learners need a calendar reminder for the scheduled session.

## Things to know

Attach this module to a SmartPath and assign it to learners. The exact session date, time, instructor, and link or location are entered when you create the **batch** - see [How to Create SmartPath with Learning Sessions](https://help.smartwinnr.com/modules/smartpath/create-and-manage/how-to-create-smartpath-with-learning-sessions).

After the session, the instructor marks attendance. The segment turns **Completed** for each learner only once attendance is recorded. Attendance can be marked per user, in bulk, or through a QR code that learners scan at the session. See [how to mark attendance for Learning Sessions](https://help.smartwinnr.com/modules/smartpath/features/how-to-mark-the-attendance-for-users-in-learning-sessions/).