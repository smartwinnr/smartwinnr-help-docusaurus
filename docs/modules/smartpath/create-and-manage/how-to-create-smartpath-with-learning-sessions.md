---
id: 60b8befc4dda6972e0931f8a
title: How to Create SmartPath with Learning Sessions?
description: >-
  In the similar way, we add modules with Quizzes, surveys, SmartFeeds, video
  coaching, etc to a SmartPath, we can also add modules with learning sessions…
slug: how-to-create-smartpath-with-learning-sessions
sidebar_position: 248
last_update:
  date: 2027-01-02
  author: Sruthi Suresh
source:
  helpscout_id: 60b8befc4dda6972e0931f8a
  helpscout_url: >-
    https://help.smartwinnr.com/article/248-how-to-create-a-learning-session-for-smartpaths
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
  privilege: smartpaths
tags:
  - smartpath
  - admin
draft: false
---

> **At a glance** - Add a Learning Session module to a SmartPath, then create batches with session, learner, and reminder details.

Just as you add modules with quizzes, surveys, SmartFeeds, or video coaching to a SmartPath, you can add modules with **Learning Sessions**. These can be virtual or classroom sessions.

## Before you start

Create the module with a Learning Session segment first. See [How to add Learning Sessions in a SmartPath Module](https://help.smartwinnr.com/modules/smartpath/create-and-manage/how-to-add-learning-sessions-in-smartpath-module). For the general SmartPath creation flow, see [How to create a SmartPath](https://help.smartwinnr.com/modules/smartpath/create-and-manage/how-to-create-a-smartpath).

## Steps

### 1. Open or create the SmartPath

Go to **EDITOR > LEARNING AND KNOWLEDGE > SmartPaths > View All SmartPaths**. Select an existing SmartPath or create a new one.

![dsdfg](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mycyrjrk.png)

### 2. Fill the SmartPath details

Complete the SmartPath details and move to the Path step.

![pathstep](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mycytabx.png)

### 3. Add the module containing the Learning Session

Select the modules to attach, including the one with the Learning Session segment. You can create a new module or copy from the Module Library.

![slectoradd](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mycyv8dg.png)

The SmartPath is created with its module details:

![moddeteyasij](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mycyyvdk.png)

After saving, click **Batches**.

![batc](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mycz0b46.png)

### 4. Open batches

Click **Create Batches** on the page to create a training batch.

![createbatch](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-myczfwe0.png)

### 5. Create the batch

You are redirected to a page where you can enter basic details such as **Batch Name**, **Start Date**, **End Date**, **Time**, **Due Date**, and **Time Zone**.

![firstoverview](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-myczhmyz.png)

On the learners page, you can select learners for this batch. You can select users based on group and metadata as well. After selecting users, click **Next**.

![leanerfilling](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydx82u1.png)

You are redirected to the Live Sessions page. Here, you can fill in the classroom session and virtual session details. In a classroom session, you can enter the start and end times, instructor name, location, and session details.

![livepage](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydxbq9g.png)

For a virtual session, you can fill in the start and end times, instructor name, session link, and session details.

![virsession](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydxxeow.png)

For each live session, this SmartPath gets its own date, instructor, and venue in the batch. Times use the batch time zone. If you have many sessions to schedule, you can fill them in from a CSV file. The CSV also sets outside trainers, venue, seats, and cost. You can use the CSV to upload details.

You can download the template, fill in the details, and upload it.

![downloscsv](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydxfdj9.png)

* **Session Link:** Mandatory for **virtual sessions**. Use the meeting link for Zoom, Google Meet, Microsoft Teams, and similar tools.
* **Session Location:** Mandatory for **classroom sessions**. Enter the room or venue address.
* **Session Details:** Add the topics covered, session objectives, and anything learners should know or prepare in advance.

Add **reminders** to nudge learners to complete their training and attend the session:

![remin](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydxzd90.png)

You can add reminders based on the number of days before batch end or on a date and time.

![reminder](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydy0ao1.png)

You can choose who receives the reminder as well. Assign it to learners who have not completed the training, learners who have completed it, or everyone.

![whomneed tosent](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydy2im3.png)

You can also change the email subject and message as needed.

Then move to the review and create page. You can see all details on a single page. After you verify everything, click **Create Batch**.

![review](/img/helpscout/authored/how-to-create-smartpath-with-learning-sessions-mydy5bvo.png)

The batch is created for the SmartPath.

## Tips

- Use the module copy option from the Module Library when you want to reuse an existing Learning Session setup.
- Use the CSV upload when you need to schedule many live sessions at once.
- Use reminders to keep learners on track before the batch ends.
- Review the batch summary carefully before you click **Create Batch**.

## Things to know

:::note
Each live session in the batch keeps its own date, instructor, and venue. Times follow the batch time zone.
:::

:::note
You can use the CSV template to upload outside trainers, venue, seats, and cost along with session details.
:::

:::note
**Session Link** is required for virtual sessions, and **Session Location** is required for classroom sessions.
:::

:::note
After the session takes place, the instructor marks attendance. The Learning Session segment turns **Completed** for each learner only after attendance is recorded.
:::

## After the session: attendance

Once the session takes place, the instructor marks attendance. The Learning Session segment turns **Completed** for each learner only after attendance is recorded.

* [How to mark attendance for users in Learning Sessions](https://help.smartwinnr.com/modules/smartpath/features/how-to-mark-the-attendance-for-users-in-learning-sessions/)
* [How learners see the session details](https://help.smartwinnr.com/modules/smartpath/for-learners/how-to-join-a-learning-session/)