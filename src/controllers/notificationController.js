import Notification from '../models/Notification.js';

export async function getNotifications(req, res) {
  try {
    const isAdmin = req.user?.role === 'admin';
    const filter = isAdmin
      ? { forRole: 'admin' }
      : { recipient: req.user._id };

    const limit = Math.min(Number(req.query.limit || 20), 50);

    const [notifications, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
      Notification.countDocuments({ ...filter, read: false }),
    ]);

    return res.json({
      notifications,
      unreadCount,
    });
  } catch (error) {
    console.error('getNotifications error:', error);
    return res.status(500).json({ message: 'Could not load notifications.' });
  }
}

export async function markAsRead(req, res) {
  try {
    const { id } = req.params;
    const notification = await Notification.findById(id);
    if (!notification) {
      return res.status(404).json({ message: 'Notification not found.' });
    }

    notification.read = true;
    notification.readAt = new Date();
    await notification.save();

    return res.json({ message: 'Notification marked as read.', notification });
  } catch (error) {
    console.error('markAsRead error:', error);
    return res.status(500).json({ message: 'Could not update notification.' });
  }
}

export async function markAllAsRead(req, res) {
  try {
    const isAdmin = req.user?.role === 'admin';
    const filter = isAdmin
      ? { forRole: 'admin', read: false }
      : { recipient: req.user._id, read: false };

    await Notification.updateMany(filter, {
      $set: { read: true, readAt: new Date() },
    });

    return res.json({ message: 'All notifications marked as read.' });
  } catch (error) {
    console.error('markAllAsRead error:', error);
    return res.status(500).json({ message: 'Could not update notifications.' });
  }
}
