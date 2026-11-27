import Order from '../models/Order.js';

export default async function syncArchivedCustomerSnapshot(user) {
  const customerSnapshot = {
    'archive.customerSnapshot.name': user.name,
    'archive.customerSnapshot.email': user.email,
    'archive.customerSnapshot.profileImageUrl': user.profileImageUrl || '',
  };
  if (user.phone) customerSnapshot['archive.customerSnapshot.phone'] = user.phone;

  return Order.updateMany(
    {
      user: user._id,
      'archive.archivedAt': { $exists: true },
    },
    { $set: customerSnapshot },
  );
}
